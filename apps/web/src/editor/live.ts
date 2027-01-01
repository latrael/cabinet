// Live preview: Markdown is formatted as you type and its marks show only where the cursor is.
// The document is always the plain Markdown; everything here is decoration. Each line looks the way the same
// line does in the reading view (see lib/embeds.css), so nothing moves when you go from one to the other.

import { syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { isDay } from '@cabinet/core/days';
import { isAttachmentTarget } from '@cabinet/core/links';
import { isFolderTarget } from '@cabinet/core/notes';
import { today } from '../lib/base.ts';
import { fillEmbeds } from '../lib/embeds.ts';
import { blankLines, DUE, dueHtml, embedHtml, escapeHtml, imageHtml, linkHtml, linkParts, type Callout, type LinkParts, type Near } from '../lib/markdown.ts';
import { mathHtml } from '../lib/math.ts';
import { calloutAt, drawnBlocks, ownLines } from './blocks.ts';
import { follow, followLink, focused, Html, linksChanged, openOutside, setFocused, toggleTask, touched, watchFocus, type FollowLink } from './live-base.ts';
import { quoteMarks, textStart } from './lists.ts';
import { linkResolver } from './resolver.ts';
import '../lib/embeds.css';
import './live.css';

// ------------------------------------------------------------------ widgets

class WikiLinkWidget extends WidgetType {
  readonly html: string;
  readonly className: string;
  constructor(parts: LinkParts) {
    super();
    const { target, heading, arg } = parts;
    const known = isAttachmentTarget(target) || isFolderTarget(target) || isDay(target);
    const r = isAttachmentTarget(target) ? undefined : linkResolver.get(target);
    const waiting = r === undefined && !known;
    const missing = r === null && !isDay(target);
    // Until it is known what it points at, it is just a name.
    const name = `<a class="wikilink ui-mention" data-target="${escapeHtml(target)}"><u>${escapeHtml(arg ?? target + (heading ? ` › ${heading}` : ''))}</u></a>`;
    this.html = waiting ? name : linkHtml(parts, r?.kind === 'item' ? { id: r.item.id, title: r.item.title, item: r.item } : null, linkResolver.kinds);
    this.className = 'cm-wikilink' + (missing ? ' cm-wikilink-missing' : '') + (isFolderTarget(target) ? ' cm-wikilink-folder' : '');
  }
  eq(o: WikiLinkWidget) {
    return o.html === this.html && o.className === this.className;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('template');
    box.innerHTML = this.html;
    const a = box.content.firstElementChild as HTMLAnchorElement;
    a.classList.add(...this.className.split(' '));
    a.removeAttribute('href');
    a.draggable = false;
    if (a.classList.contains('cm-wikilink-missing')) a.title = a.classList.contains('cm-wikilink-folder') ? 'There is no folder with this name' : 'Not in your library yet. Click to create it.';
    const file = a.hasAttribute('data-file') ? this.html.match(/href="([^"]*)"/)?.[1] : undefined;
    a.addEventListener('mousedown', (e) => e.preventDefault());
    a.addEventListener('click', (e) => {
      if (!file) return void followLink(view, e);
      e.preventDefault();
      openOutside(file.replace(/&amp;/g, '&'));
    });
    return a;
  }
  ignoreEvent() {
    return true;
  }
}

/** A picture, player, PDF, card or note shown in place. */
class EmbedWidget extends Html {
  toDOM(view: EditorView) {
    const el = super.toDOM(view);
    const size = () => view.requestMeasure();
    for (const m of el.querySelectorAll('img, video, iframe')) m.addEventListener(m.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', size);
    for (const m of el.querySelectorAll('img')) {
      m.addEventListener('error', () => {
        m.classList.add('embed-broken');
        size();
      });
    }
    fillEmbeds(el, size);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'cm-embed-edit';
    edit.textContent = 'Edit';
    edit.title = 'Show the Markdown';
    el.append(edit);
    const reveal = () => {
      const pos = view.posAtDOM(el);
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(pos + 3, view.state.doc.lineAt(pos).to) } });
    };
    el.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('button, img')) e.preventDefault();
    });
    el.addEventListener('click', (e) => {
      if (followLink(view, e)) return;
      if ((e.target as HTMLElement).closest('.cm-embed-edit, img')) reveal();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-l-marker';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Done' : 'To do');
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      toggleTask(view, line.number);
    });
    el.append(box);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const BULLET = new Html('bullet', '•', 'cm-l-marker cm-l-bullet');
const HIDE = Decoration.replace({});

function embedWidget(parts: LinkParts): EmbedWidget {
  const ref = isAttachmentTarget(parts.target) || isFolderTarget(parts.target) ? null : linkResolver.get(parts.target);
  const found = ref?.kind === 'item' ? { id: ref.item.id, title: ref.item.title, item: ref.item } : null;
  const loading = ref === undefined;
  const key = JSON.stringify([parts, loading, found?.item.updated, found?.title]);
  return new EmbedWidget(key, loading ? '<span class="embed-loading"></span>' : embedHtml(parts, found), 'cm-embed');
}

// ------------------------------------------------------------------ inline and line decorations

/** How a line is drawn. */
interface Row {
  cls: string[];
  attrs: Record<string, string>;
  /** Where its text starts: what is before it is drawn, and the cursor steps over it. */
  start: number;
  /** Quotes it is in, without the one that is a coloured block. */
  quotes: number;
  /** Lists it is in. */
  depth: number;
  /** A bullet, number or box hangs in front of it. */
  hangs: boolean;
}

interface Item {
  depth: number;
  /** Columns before its text. */
  inner: number;
  /** On its first line. */
  node: SyntaxNode | null;
  done: boolean;
  task: boolean;
  /** It is right in a coloured block, where a list has a line down its side. */
  side: boolean;
}

interface Drawn {
  decorations: DecorationSet;
  /** Starts of lines (indent, bullet, quote mark) that the cursor steps over. */
  starts: DecorationSet;
}

function decorate(view: EditorView): Drawn {
  const { state } = view;
  const { doc } = state;
  const out: Array<Range<Decoration>> = [];
  const seen = new Set<string>();
  const rows = new Map<number, Row>();
  const items = new Map<number, Item>();
  const sources = new Set<number>();

  const row = (from: number) => {
    let r = rows.get(from);
    if (!r) rows.set(from, (r = { cls: [], attrs: {}, start: from, quotes: 0, depth: 0, hangs: false }));
    return r;
  };
  // A plugin may not replace line breaks, so nothing here ever spans two lines.
  const oneLine = (from: number, to: number) => doc.lineAt(from).to >= to;
  const hide = (from: number, to: number) => {
    if (to > from && oneLine(from, to)) out.push(HIDE.range(from, to));
  };
  const put = (from: number, to: number, widget: WidgetType) => out.push(Decoration.replace({ widget }).range(from, to));
  const cls = (from: number, to: number, className: string, attributes?: Record<string, string>) => {
    if (to > from) out.push(Decoration.mark({ class: className, attributes }).range(from, to));
  };
  const eachLine = (from: number, to: number, fn: (l: { from: number; to: number; text: string }) => void) => {
    const last = doc.lineAt(to).number;
    for (let n = doc.lineAt(from).number; n <= last; n++) fn(doc.line(n));
  };
  /** The rendered thing in place of its Markdown, or under it while it is being edited. */
  const show = (from: number, to: number, widget: WidgetType) => {
    if (!oneLine(from, to)) return;
    if (touched(state, from, to)) out.push(Decoration.widget({ widget, side: 1 }).range(to));
    else put(from, to, widget);
  };
  const calloutOf = (quote: SyntaxNode): Callout | null => (quote.parent?.parent ? null : calloutAt(doc, quote));

  const enter = (node: SyntaxNode, vFrom: number, vTo: number): boolean | void => {
    const { name, from, to } = node;
    const id = `${name}:${from}:${to}`;
    if (seen.has(id)) return;
    seen.add(id);
    const live = !touched(state, from, to);

    const heading = /^ATXHeading(\d)$/.exec(name);
    if (heading) {
      const l = doc.lineAt(from);
      row(l.from).cls.push('cm-l-heading', `cm-l-h${heading[1]}`);
      const mark = node.getChild('HeaderMark');
      if (mark && !touched(state, l.from, l.to)) hide(mark.from, Math.min(l.to, mark.to + (/^\s*/.exec(doc.sliceString(mark.to, l.to))?.[0].length ?? 0)));
      return;
    }

    switch (name) {
      case 'Emphasis':
      case 'StrongEmphasis':
      case 'Strikethrough':
      case 'Highlight':
      case 'InlineCode': {
        if (name === 'Highlight') cls(from, to, 'cm-l-highlight');
        if (name === 'InlineCode') cls(from, to, 'cm-l-code');
        if (!live) return;
        const mark: Record<string, string> = { Emphasis: 'EmphasisMark', StrongEmphasis: 'EmphasisMark', Strikethrough: 'StrikethroughMark', Highlight: 'HighlightMark', InlineCode: 'CodeMark' };
        for (const m of node.getChildren(mark[name])) hide(m.from, m.to);
        return;
      }
      case 'Escape':
        if (live) hide(from, from + 1);
        return;
      case 'Link': {
        const url = node.getChild('URL');
        const marks = node.getChildren('LinkMark');
        // Words in square brackets are only that.
        if (!url && !node.getChild('LinkLabel')) cls(from, to, 'cm-l-words');
        if (!url || marks.length < 2 || marks[1].from <= marks[0].to || !oneLine(from, to)) return;
        cls(marks[0].to, marks[1].from, live ? 'cm-l-link cm-l-open' : 'cm-l-link', { 'data-href': doc.sliceString(url.from, url.to) });
        if (live) {
          hide(from, marks[0].to);
          hide(marks[1].from, to);
        }
        return;
      }
      case 'Autolink':
        if (live) for (const m of node.getChildren('LinkMark')) hide(m.from, m.to);
        return;
      case 'URL':
        if (node.parent?.name !== 'Link' && node.parent?.name !== 'Image') cls(from, to, live ? 'cm-l-link cm-l-open' : 'cm-l-link', { 'data-href': doc.sliceString(from, to) });
        return;
      case 'Image': {
        const url = node.getChild('URL');
        const marks = node.getChildren('LinkMark');
        if (!url || marks.length < 2) return false;
        const href = doc.sliceString(url.from, url.to);
        const text = doc.sliceString(marks[0].to, marks[1].from);
        show(from, to, new EmbedWidget(JSON.stringify([href, text]), imageHtml(href, text), 'cm-embed'));
        return false;
      }
      case 'WikiEmbed':
        show(from, to, embedWidget(linkParts(doc.sliceString(from + 3, to - 2))));
        return false;
      case 'WikiLink': {
        const parts = linkParts(doc.sliceString(from + 2, to - 2));
        if (live) put(from, to, new WikiLinkWidget(parts));
        else cls(from, to, 'cm-wikilink', { 'data-target': parts.target });
        return false;
      }
      case 'InlineMath':
      case 'BlockMath': {
        if (!oneLine(from, to)) {
          eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
            row(l.from).cls.push('cm-l-mathsource');
            sources.add(l.from);
          });
          return false; // drawn by `blocks`
        }
        const src = doc.sliceString(from, to);
        const display = src.startsWith('$$');
        const widget = () => new Html(src, mathHtml(display ? src.slice(2, -2) : src.slice(1, -1), display), display ? 'cm-l-math md-math' : 'cm-l-math');
        const whole = name === 'BlockMath' && ownLines(doc, node);
        if (!live || whole) cls(from, to, 'cm-l-mathtext');
        if (whole) return false; // drawn by `blocks`
        if (live) put(from, to, widget());
        else if (display) out.push(Decoration.widget({ widget: widget(), side: 1 }).range(to));
        return false;
      }
      case 'HorizontalRule':
        if (live) {
          row(doc.lineAt(from).from).cls.push('cm-l-rule');
          hide(from, to);
        }
        return;
      case 'FencedCode': {
        const info = node.getChild('CodeInfo');
        const last = doc.lineAt(to);
        const closed = node.getChildren('CodeMark').length > 1;
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
          const r = row(l.from);
          sources.add(l.from);
          r.cls.push('cm-l-codeblock');
          if (l.from <= from) {
            r.cls.push('cm-l-fence', 'cm-l-codeblock-first');
            if (live && info) r.attrs['data-lang'] = doc.sliceString(info.from, info.to);
            if (live) hide(from, l.to);
          }
          if (l.from === last.from) {
            r.cls.push('cm-l-codeblock-last');
            if (closed && l.from > from) {
              r.cls.push('cm-l-fence');
              if (live) hide(Math.max(l.from, quoteMarks(state, last).end), l.to);
            }
          }
        });
        return;
      }
      case 'HTMLBlock':
      case 'CommentBlock':
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => sources.add(l.from));
        return;
      case 'Blockquote': {
        for (let p = node.parent; p; p = p.parent) if (p.name === 'Blockquote') return; // the outer one draws them all
        const first = doc.lineAt(from);
        const callout = calloutOf(node);
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
          const r = row(l.from);
          const marks = quoteMarks(state, doc.lineAt(l.from));
          if (!marks.depth) return;
          hide(l.from, marks.end);
          r.start = marks.end;
          r.quotes = marks.depth - (callout ? 1 : 0);
          if (r.quotes) r.cls.push('cm-l-quote');
          if (!callout) return;
          r.cls.push('cm-l-callout', `c-${callout.color}`);
          if (l.to >= to) r.cls.push('cm-l-callout-last');
          if (l.from !== first.from) return;
          r.cls.push('cm-l-callout-first');
          const tag = Math.min(l.to, marks.end + callout.mark);
          if (touched(state, l.from, l.to)) {
            r.cls.push('cm-l-callout-title');
            cls(marks.end, tag, 'cm-l-tag');
          } else {
            r.cls.push(callout.title ? 'cm-l-callout-title' : 'cm-l-callout-bare');
            if (callout.written || !callout.title) hide(marks.end, tag);
            else put(marks.end, l.to, new Html(callout.title, escapeHtml(callout.title), ''));
          }
        });
        return;
      }
      case 'ListItem': {
        let depth = 0;
        let list: SyntaxNode | null = null;
        for (let p = node.parent; p; p = p.parent) {
          if (p.name === 'BulletList' || p.name === 'OrderedList') {
            depth++;
            list = p;
          }
        }
        const first = doc.lineAt(from);
        const mark = node.getChild('ListMark');
        const task = node.getChild('Task')?.getChild('TaskMarker');
        const quote = list?.parent?.name === 'Blockquote' ? list.parent : null;
        const item = {
          depth,
          inner: (mark?.to ?? from) - quoteMarks(state, first).end + 1,
          task: !!task,
          done: !!task && /x/i.test(doc.sliceString(task.from, task.to)),
          side: !!quote && !!calloutOf(quote),
        };
        // Blank lines after it are not in it.
        const end = from + doc.sliceString(from, to).replace(/[\s>]+$/, '').length;
        eachLine(Math.max(from, vFrom), Math.max(from, Math.min(end, vTo)), (l) => items.set(l.from, { ...item, node: l.from === first.from ? node : null }));
        return;
      }
      case 'Table':
        // Rendered by `blocks`; while it is edited the source lines up in a fixed-width font.
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
          row(l.from).cls.push('cm-l-tablesource');
          sources.add(l.from);
        });
        return;
    }
  };

  for (const { from, to } of view.visibleRanges) syntaxTree(state).iterate({ from, to, enter: (n) => enter(n.node, from, to) });

  // A line made with Shift-Enter is part of the item once it has text. It lines up before that too.
  for (const r of state.selection.ranges) {
    const l = doc.lineAt(r.head);
    const above = l.length && !l.text.trim() && l.number > 1 ? items.get(doc.line(l.number - 1).from) : undefined;
    if (above && l.length >= above.inner && !items.has(l.from)) items.set(l.from, { ...above, node: null });
  }

  for (const [at, item] of items) {
    const l = doc.lineAt(at);
    const { end } = quoteMarks(state, l);
    const gap = /^\s*/.exec(l.text.slice(end - l.from))![0].length;
    const mark = item.node?.getChild('ListMark');
    const r = row(at);
    if (mark) {
      if (mark.to === l.to || mark.from !== end + gap) continue; // a dash that is no bullet yet, or a list in a list on one line
      const task = item.node!.getChild('Task')?.getChild('TaskMarker');
      const ordered = /\d/.test(doc.sliceString(mark.from, mark.to));
      const after = Math.min(l.to, (task && !ordered ? task.to : mark.to) + 1);
      hide(end, mark.from);
      if (ordered) {
        cls(mark.from, mark.to, 'cm-l-marker cm-l-number');
        hide(mark.to, after);
        if (task) put(task.from, Math.min(l.to, task.to + 1), new CheckboxWidget(item.done));
      } else put(mark.from, after, task ? new CheckboxWidget(item.done) : BULLET);
      r.start = task ? Math.min(l.to, task.to + 1) : after;
      r.hangs = true;
      r.cls.push('cm-l-item');
    } else if (gap) {
      // Code keeps the spaces that are its own.
      r.start = end + (sources.has(at) ? Math.min(gap, item.inner) : gap);
      hide(end, r.start);
    }
    r.depth = item.depth;
    if (item.side) r.cls.push('cm-l-side');
    if (sources.has(at) || !l.text.trim()) continue;
    if (item.done) r.cls.push('cm-l-done');
    if (item.task && !touched(state, l.from, l.to)) {
      for (const m of l.text.slice(r.start - l.from).matchAll(/(?<=^|\s)due:\d/g)) {
        const due = DUE.exec(l.text.slice(r.start - l.from + m.index));
        const from = r.start + m.index;
        if (due && !/Code|Math|URL|Link/.test(syntaxTree(state).resolveInner(from, 1).name)) put(from, from + due[0].length, new Html(due[1] + item.done + today(), dueHtml(due[1], item.done), 'cm-l-due'));
      }
    }
  }

  // ------------------------------------------------------------ blank lines

  const blank = (n: number) => {
    const l = doc.line(n);
    return !/[^\s>]/.test(l.text) && !sources.has(l.from) && quoteMarks(state, l);
  };
  /** What is on a line, seen from a blank one in `depth` quotes. */
  const near = (n: number, depth: number, above: boolean): Near | null => {
    if (n < 1 || n > doc.lines) return null;
    const l = doc.line(n);
    const marks = quoteMarks(state, l);
    if (marks.depth < depth) return null;
    const at = Math.min(l.to, marks.end + (/^\s*/.exec(l.text.slice(marks.end - l.from))?.[0].length ?? 0));
    let inside = marks.depth;
    for (let p: SyntaxNode | null = syntaxTree(state).resolveInner(marks.depth > depth ? l.from + l.text.indexOf('>') : at, 1); p; p = p.parent) {
      if (p.name === 'Blockquote') {
        const callout = calloutOf(p);
        if (marks.depth > depth && callout) return 'callout';
        if (marks.depth === depth && callout && depth === 1 && doc.lineAt(p.from).number === n) return 'heading';
        inside--;
      } else if (marks.depth === depth) {
        if (/^ATXHeading/.test(p.name)) return 'heading';
        if (p.name === 'ListMark' && !above) return 'list';
      }
      if (inside < 0) break;
    }
    return 'text';
  };
  for (const { from, to } of view.visibleRanges) {
    const last = doc.lineAt(to).number;
    for (let n = doc.lineAt(from).number; n <= last; n++) {
      const here = blank(n);
      if (!here) continue;
      const same = (m: number) => m >= 1 && m <= doc.lines && (blank(m) || { depth: -1 }).depth === here.depth;
      let top = n;
      let end = n;
      while (same(top - 1)) top--;
      while (same(end + 1)) end++;
      const gaps = blankLines(end - top + 1, near(top - 1, here.depth, true), near(end + 1, here.depth, false));
      for (; n <= Math.min(end, last); n++) {
        const l = doc.line(n);
        const spaces = l.length > quoteMarks(state, l).end - l.from;
        const r = row(l.from);
        r.cls.push('cm-l-gap');
        // A line that is only spaces has just been started, so it is a whole one.
        r.attrs['data-by'] = spaces && touched(state, l.from, l.to) ? 'full' : gaps[n - top];
      }
      n--;
    }
  }

  const starts: Array<Range<Decoration>> = [];
  for (const [at, r] of rows) {
    if (r.start > at) starts.push(HIDE.range(at, r.start));
    const style = [r.depth && `--i:${r.depth}`, r.quotes && `--q:${r.quotes}`].filter(Boolean).join(';');
    if (style) r.attrs.style = style;
    if (r.hangs) r.cls.push('cm-l-hangs');
    if (r.cls.length || style) out.push(Decoration.line({ class: r.cls.join(' '), attributes: r.attrs }).range(at));
  }
  return { decorations: Decoration.set(out, true), starts: Decoration.set(starts, true) };
}

const inline = ViewPlugin.fromClass(
  class {
    drawn: Drawn;
    private unsubscribe: () => void;
    constructor(view: EditorView) {
      this.drawn = decorate(view);
      this.unsubscribe = linkResolver.subscribe(() => view.dispatch({ effects: linksChanged.of(null) }));
    }
    update(u: ViewUpdate) {
      // Redrawing the text an accent or an input method is still composing would cancel it.
      if (u.view.composing && u.docChanged) this.drawn = { decorations: this.drawn.decorations.map(u.changes), starts: this.drawn.starts.map(u.changes) };
      else if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(linksChanged) || e.is(setFocused))) || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.drawn = decorate(u.view);
      }
    }
    destroy() {
      this.unsubscribe();
    }
  },
  {
    decorations: (v) => v.drawn.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.drawn.starts ?? Decoration.none),
  },
);

/** A click or an arrow key that lands before a bullet goes to its text; left from there is the line above. */
const beforeBullets = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || !tr.isUserEvent('select')) return tr;
  const { main, ranges } = tr.newSelection;
  if (ranges.length > 1 || !main.empty) return tr;
  const line = tr.newDoc.lineAt(main.head);
  const start = textStart(tr.startState, line);
  if (main.head >= start) return tr;
  const was = tr.startState.selection.main;
  const left = was.empty && was.head === start && !tr.isUserEvent('select.pointer') && line.from > 0;
  return [tr, { selection: EditorSelection.single(left ? line.from - 1 : start), sequential: true }];
});

/** The extensions that make an editor a live preview. */
export function livePreview(open: FollowLink): Extension {
  return [
    follow.of(open),
    focused,
    watchFocus,
    inline,
    beforeBullets,
    drawnBlocks,
    EditorView.editorAttributes.of({ class: 'cm-live' }),
    EditorView.domEventHandlers({
      mousedown(e) {
        const el = (e.target as HTMLElement).closest?.<HTMLElement>('.cm-l-link');
        if (!el || e.button !== 0 || !(el.classList.contains('cm-l-open') || e.metaKey || e.ctrlKey)) return false;
        e.preventDefault();
        return true;
      },
      click(e) {
        const el = (e.target as HTMLElement).closest?.<HTMLElement>('.cm-l-link');
        if (!el || !(el.classList.contains('cm-l-open') || e.metaKey || e.ctrlKey)) return false;
        openOutside(el.dataset.href ?? '');
        return true;
      },
    }),
  ];
}
