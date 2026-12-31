// Live preview: Markdown is formatted as you type and its marks show only where the cursor is.
// The document is always the plain Markdown; everything here is decoration.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, Facet, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { isAttachmentTarget } from '@cabinet/core/links';
import { folderFromTarget, isFolderTarget } from '@cabinet/core/notes';
import { fillEmbeds } from '../lib/embeds.ts';
import { CALLOUT, calloutTitle, calloutTone, embedHtml, fileLabel, imageHtml, linkParts, mediaUrl, renderMarkdown, type LinkParts, type Resolver } from '../lib/markdown.ts';
import { mathHtml } from '../lib/math.ts';
import { textStart } from './lists.ts';
import { linkResolver } from './resolver.ts';
import './live.css';

export type OpenLink = (target: string, opts: { newTab: boolean; heading?: string }) => void;

const openLink = Facet.define<OpenLink, OpenLink>({ combine: (v) => v[0] ?? (() => {}) });
const linksChanged = StateEffect.define<null>();
const setFocused = StateEffect.define<boolean>();
const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFocused) ? e.value : v), value),
});

/** The cursor or selection is in or right next to this range, so its Markdown is shown. */
function touched(state: EditorState, from: number, to: number): boolean {
  return state.field(focused) && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

const resolve: Resolver = (target) => {
  const r = linkResolver.get(target);
  return r?.kind === 'item' ? { id: r.item.id, title: r.item.title, item: r.item } : null;
};

export function openOutside(href: string) {
  const url = mediaUrl(/^www\./i.test(href) ? `https://${href}` : /^[^\s/:]+@[^\s/]+$/.test(href) ? `mailto:${href}` : href);
  if (/^(https?:|mailto:|\/files\/)/i.test(url)) window.open(url, '_blank', 'noopener');
}

/** Clicks on links in rendered pieces (tables, embedded notes, cards). True when it was one. */
function followLink(view: EditorView, e: MouseEvent): boolean {
  const a = (e.target as HTMLElement).closest?.('a');
  if (!a) return false;
  e.preventDefault();
  const newTab = e.metaKey || e.ctrlKey;
  const { id, target, folder, heading } = a.dataset;
  if (folder) view.state.facet(openLink)(folder + '/', { newTab });
  else if (id || target) view.state.facet(openLink)((id ?? target)!, { newTab, heading });
  else openOutside(a.getAttribute('href') ?? '');
  return true;
}

// ------------------------------------------------------------------ widgets

class Html extends WidgetType {
  readonly key: string;
  readonly html: string;
  readonly className: string;
  readonly block: boolean;
  constructor(key: string, html: string, className: string, block = false) {
    super();
    this.key = key;
    this.html = html;
    this.className = className;
    this.block = block;
  }
  eq(other: Html) {
    return other.key === this.key && other.className === this.className;
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.block ? 'div' : 'span');
    el.className = this.className;
    el.innerHTML = this.html;
    void view;
    return el;
  }
}

class WikiLinkWidget extends WidgetType {
  readonly parts: LinkParts;
  readonly label: string;
  readonly state: 'found' | 'missing' | 'loading';
  constructor(parts: LinkParts, label: string, state: 'found' | 'missing' | 'loading') {
    super();
    this.parts = parts;
    this.label = label;
    this.state = state;
  }
  eq(o: WikiLinkWidget) {
    return o.label === this.label && o.state === this.state && o.parts.target === this.parts.target && o.parts.heading === this.parts.heading;
  }
  toDOM(view: EditorView) {
    const a = document.createElement('a');
    a.className = 'cm-wikilink' + (this.state === 'missing' ? ' cm-wikilink-missing' : '') + (isFolderTarget(this.parts.target) ? ' cm-wikilink-folder' : '');
    a.dataset.target = this.parts.target;
    a.textContent = this.label;
    if (this.state === 'missing') a.title = isFolderTarget(this.parts.target) ? 'There is no folder with this name' : 'Not in your cabinet yet. Click to create it.';
    a.addEventListener('mousedown', (e) => e.preventDefault());
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (isAttachmentTarget(this.parts.target)) openOutside(this.parts.target);
      else view.state.facet(openLink)(this.parts.target, { newTab: e.metaKey || e.ctrlKey, heading: this.parts.heading });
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

/** Tick or untick the task on a line. False when the line is not a task. */
export function toggleTask(view: EditorView, lineNumber: number): boolean {
  const line = view.state.doc.line(lineNumber);
  const m = /^([\s>]*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line.text);
  if (!m) return false;
  const at = line.from + m[1].length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' });
  return true;
}

/** Start of the nth cell of a table row, in the row's text. */
function cellStart(row: string, n: number): number {
  let i = /^\s*\|/.exec(row)?.[0].length ?? 0;
  for (let cell = 0; cell < n; i++) {
    if (i >= row.length) return row.length;
    if (row[i] === '|' && row[i - 1] !== '\\') cell++;
  }
  return i + (/^\s*/.exec(row.slice(i))?.[0].length ?? 0);
}

class TableWidget extends Html {
  toDOM(view: EditorView) {
    const el = super.toDOM(view);
    el.title = 'Click a cell to edit the table';
    el.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('a')) return e.preventDefault();
      const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('td, th');
      e.preventDefault();
      const first = view.state.doc.lineAt(view.posAtDOM(el)).number;
      const row = (cell?.closest('tr') as HTMLTableRowElement | null)?.rowIndex ?? 0;
      const line = view.state.doc.line(Math.min(view.state.doc.lines, first + (row ? row + 1 : 0)));
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(line.to, line.from + cellStart(line.text, cell?.cellIndex ?? 0)) } });
    });
    el.addEventListener('click', (e) => followLink(view, e));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const BULLET = new Html('bullet', '•', 'cm-l-marker cm-l-bullet');
const RULE = new Html('hr', '<hr>', 'cm-l-rule');
const HIDE = Decoration.replace({});

// ------------------------------------------------------------------ inline and line decorations

const INDENT = 1.7; // em per list level

function embedWidget(parts: LinkParts): EmbedWidget {
  const ref = isAttachmentTarget(parts.target) || isFolderTarget(parts.target) ? null : linkResolver.get(parts.target);
  const found = ref?.kind === 'item' ? { id: ref.item.id, title: ref.item.title, item: ref.item } : null;
  const loading = ref === undefined;
  const key = JSON.stringify([parts, loading, found?.item.updated, found?.title]);
  return new EmbedWidget(key, loading ? '<span class="embed-loading"></span>' : embedHtml(parts, found), 'cm-embed');
}

function linkWidget(parts: LinkParts): WikiLinkWidget {
  const { target, heading, arg } = parts;
  if (isAttachmentTarget(target)) return new WikiLinkWidget(parts, arg ?? fileLabel(target), 'found');
  const r = linkResolver.get(target);
  const name = r?.kind === 'item' ? r.item.title : isFolderTarget(target) ? folderFromTarget(target) : target;
  return new WikiLinkWidget(parts, arg ?? name + (heading ? ` › ${heading}` : ''), r === undefined ? 'loading' : r ? 'found' : 'missing');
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
  const starts: Array<Range<Decoration>> = [];
  const seen = new Set<string>();
  const lines = new Map<number, { cls: string[]; attrs: Record<string, string> }>();
  const items = new Map<number, { depth: number; inner: number; node: SyntaxNode | null }>();

  const line = (from: number) => {
    let l = lines.get(from);
    if (!l) lines.set(from, (l = { cls: [], attrs: {} }));
    return l;
  };
  // A plugin may not replace line breaks, so nothing here ever spans two lines.
  const oneLine = (from: number, to: number) => doc.lineAt(from).to >= to;
  const hide = (from: number, to: number) => {
    if (to > from && oneLine(from, to)) out.push(HIDE.range(from, to));
  };
  // The start of a line looks the same with the cursor on it, so text never moves sideways.
  const start = (from: number, to: number) => {
    if (to > from) starts.push(HIDE.range(from, to));
  };
  const put = (from: number, to: number, widget: WidgetType) => out.push(Decoration.replace({ widget }).range(from, to));
  const cls = (from: number, to: number, className: string, attributes?: Record<string, string>) => {
    if (to > from) out.push(Decoration.mark({ class: className, attributes }).range(from, to));
  };
  const eachLine = (from: number, to: number, fn: (l: { from: number; to: number; text: string }, i: number) => void) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let n = first; n <= last; n++) fn(doc.line(n), n - first);
  };
  /** The rendered thing in place of its Markdown, or under it while it is being edited. */
  const show = (from: number, to: number, widget: WidgetType) => {
    if (!oneLine(from, to)) return;
    if (touched(state, from, to)) out.push(Decoration.widget({ widget, side: 1 }).range(to));
    else put(from, to, widget);
  };

  const enter = (node: SyntaxNode, vFrom: number, vTo: number): boolean | void => {
    const { name, from, to } = node;
    const id = `${name}:${from}:${to}`;
    if (seen.has(id)) return;
    seen.add(id);
    const live = !touched(state, from, to);

    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
    if (heading) {
      const l = doc.lineAt(from);
      line(l.from).cls.push('cm-l-heading', `cm-l-h${heading[1]}`);
      const mark = node.getChild('HeaderMark');
      if (name.startsWith('ATX') && mark && !touched(state, l.from, l.to)) hide(mark.from, Math.min(l.to, mark.to + (/^\s*/.exec(doc.sliceString(mark.to, l.to))?.[0].length ?? 0)));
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
        if (live) put(from, to, linkWidget(parts));
        else cls(from, to, 'cm-wikilink', { 'data-target': parts.target });
        return false;
      }
      case 'InlineMath':
      case 'BlockMath': {
        if (!oneLine(from, to)) {
          eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => line(l.from).cls.push('cm-l-mathsource'));
          return false; // drawn by `blocks`
        }
        const src = doc.sliceString(from, to);
        const display = src.startsWith('$$');
        const tex = display ? src.slice(2, -2) : src.slice(1, -1);
        if (live) put(from, to, new Html(src, mathHtml(tex, display), display ? 'cm-l-math cm-l-math-display' : 'cm-l-math'));
        else {
          cls(from, to, 'cm-l-mathtext');
          if (display) out.push(Decoration.widget({ widget: new Html(src, mathHtml(tex, true), 'cm-l-math cm-l-math-display'), side: 1 }).range(to));
        }
        return false;
      }
      case 'HorizontalRule':
        if (live) put(from, to, RULE);
        return;
      case 'FencedCode': {
        const info = node.getChild('CodeInfo');
        const last = doc.lineAt(to);
        const closed = node.getChildren('CodeMark').length > 1;
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
          const o = line(l.from);
          o.cls.push('cm-l-codeblock');
          if (l.from <= from) {
            o.cls.push('cm-l-codeblock-first');
            if (live && info) o.attrs['data-lang'] = doc.sliceString(info.from, info.to);
            if (live) hide(from, l.to);
          }
          if (l.from === last.from) {
            o.cls.push('cm-l-codeblock-last');
            if (live && closed && l.from > from) hide(l.from, l.to);
          }
        });
        return;
      }
      case 'Blockquote': {
        const first = doc.lineAt(from);
        const callout = CALLOUT.exec(doc.sliceString(from, first.to).replace(/^>\s?/, ''));
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => {
          const o = line(l.from);
          if (callout) {
            o.cls.push('cm-l-callout');
            o.attrs['data-tone'] = calloutTone(callout[1]);
            if (l.from === first.from) o.cls.push('cm-l-callout-title');
          } else o.cls.push('cm-l-quote');
          const mark = /^\s*>\s?/.exec(l.text);
          if (!mark) return;
          const text = l.from + mark[0].length;
          hide(l.from, text);
          start(l.from, text);
          if (callout && l.from === first.from && !touched(state, l.from, l.to)) {
            const tag = /^\[![\w-]+\][+-]?\s*/.exec(l.text.slice(mark[0].length))![0].length;
            if (callout[2].trim()) hide(text, text + tag);
            else put(text, text + tag, new Html(callout[1], calloutTitle(callout[1], ''), ''));
          }
        });
        return;
      }
      case 'ListItem': {
        let depth = 0;
        for (let p = node.parent; p; p = p.parent) if (p.name === 'BulletList' || p.name === 'OrderedList') depth++;
        const first = doc.lineAt(from).from;
        const mark = node.getChild('ListMark');
        const inner = (mark?.to ?? from) - first + 1;
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => items.set(l.from, { depth, inner, node: l.from === first ? node : null }));
        return;
      }
      case 'Table':
        // Rendered by `blocks`; while it is edited the source lines up in a fixed-width font.
        eachLine(Math.max(from, vFrom), Math.min(to, vTo), (l) => line(l.from).cls.push('cm-l-tablesource'));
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

  for (const [at, { depth, inner, node }] of items) {
    const l = doc.lineAt(at);
    const gap = /^\s*/.exec(l.text)![0].length;
    const mark = node?.getChild('ListMark');
    const o = line(at);
    if (mark) {
      if (mark.to === l.to || mark.from !== l.from + gap) continue; // a dash that is no bullet yet, or inside a quote
      const task = node!.getChild('Task')?.getChild('TaskMarker');
      const ordered = /\d/.test(doc.sliceString(mark.from, mark.to));
      const done = !!task && /x/i.test(doc.sliceString(task.from, task.to));
      const end = Math.min(l.to, (task && !ordered ? task.to : mark.to) + 1);
      if (done) o.cls.push('cm-l-done');
      hide(l.from, mark.from);
      if (ordered) {
        cls(mark.from, mark.to, 'cm-l-marker cm-l-number');
        hide(mark.to, end);
        if (task) put(task.from, Math.min(l.to, task.to + 1), new CheckboxWidget(done));
      } else put(mark.from, end, task ? new CheckboxWidget(done) : BULLET);
      start(l.from, task ? Math.min(l.to, task.to + 1) : end);
      o.attrs.style = `padding-left:${depth * INDENT}em;text-indent:-${INDENT}em`;
    } else {
      if (!gap) continue;
      // Code keeps the spaces that are its own.
      const lead = l.from + (o.cls.includes('cm-l-codeblock') ? Math.min(gap, inner) : gap);
      hide(l.from, lead);
      start(l.from, lead);
      o.attrs.style = `padding-left:${depth * INDENT}em`;
    }
  }

  for (const [at, { cls: names, attrs }] of lines) {
    if (names.length || attrs.style) out.push(Decoration.line({ class: names.join(' '), attributes: attrs }).range(at));
  }
  return { decorations: Decoration.set(out, true), starts: Decoration.set(starts, true) };
}

const treeChanged = (a: EditorState, b: EditorState) => syntaxTree(a) !== syntaxTree(b);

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
      else if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(linksChanged) || e.is(setFocused))) || treeChanged(u.startState, u.state)) {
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

// ------------------------------------------------------------------ tables and equations over several lines

/** Block widgets change line heights, so CodeMirror wants them from a state field. */
function drawBlocks(state: EditorState): DecorationSet {
  const out: Array<Range<Decoration>> = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 60) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      if (node.name !== 'Table' && node.name !== 'BlockMath') return !['Paragraph', 'FencedCode', 'HTMLBlock'].includes(node.name) && !/Heading/.test(node.name);
      const first = state.doc.lineAt(node.from);
      const last = state.doc.lineAt(node.to);
      if (first.number === last.number || state.doc.sliceString(first.from, node.from).trim()) return false;
      const src = state.doc.sliceString(node.from, node.to);
      const active = touched(state, first.from, last.to);
      if (node.name === 'Table') {
        if (!active) {
          const links = [...src.matchAll(/!?\[\[([^\]\n]+)\]\]/g)].map((m) => resolve(linkParts(m[1]).target)?.title);
          out.push(Decoration.replace({ widget: new TableWidget(src + JSON.stringify(links), renderMarkdown(src, resolve, { note: true }), 'cm-l-table prose-cabinet', true), block: true }).range(first.from, last.to));
        }
        return false;
      }
      const tex = src.replace(/^\$\$/, '').replace(/\$\$$/, '');
      if (!tex.trim()) return false;
      const widget = new Html(src, mathHtml(tex, true), 'cm-l-math cm-l-math-display', true);
      out.push(active ? Decoration.widget({ widget, block: true, side: 1 }).range(last.to) : Decoration.replace({ widget, block: true }).range(first.from, last.to));
      return false;
    },
  });
  return Decoration.set(out, true);
}

const blocks = StateField.define<DecorationSet>({
  create: drawBlocks,
  update(value, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(linksChanged) || e.is(setFocused)) || treeChanged(tr.startState, tr.state)) return drawBlocks(tr.state);
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The extensions that make an editor a live preview. */
export function livePreview(open: OpenLink): Extension {
  return [
    openLink.of(open),
    focused,
    EditorView.focusChangeEffect.of((_, on) => setFocused.of(on)),
    inline,
    beforeBullets,
    blocks,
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
