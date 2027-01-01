// Blocks the live editor draws as a whole while the cursor is somewhere else: tables, equations, and coloured
// blocks side by side. With the cursor in one you get its lines, and back again when it leaves.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { Annotation, EditorSelection, Prec, StateField, type EditorState, type Range, type Text, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { fillEmbeds } from '../lib/embeds.ts';
import { parseCallout, renderMarkdown, type Callout } from '../lib/markdown.ts';
import { mathHtml } from '../lib/math.ts';
import { followLink, focused, Html, linksChanged, resolve, setFocused, toggleTask } from './live-base.ts';
import { quoteMarks, textStart } from './lists.ts';
import { linkResolver } from './resolver.ts';
import { isSpace, overClass, spaceOver } from './spacing.ts';

/** Where on the screen the line that was clicked is, so it is still there when the block opens. */
const keepAt = Annotation.define<number>();

// ------------------------------------------------------------ from a place in what is shown to one in the Markdown

/** Stands for something that is drawn as one piece: a link, an equation, a picture, a date. */
export const PIECE = '￼';
const PIECES = /!?\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]*\)|\$\$[^\n]+?\$\$|\$[^$\n]+\$|(?<!\S)due:[\d-]+/g;

/** How far into `source` you are after reading `seen`, what it shows. The marks in between don't show. */
export function sourceColumn(source: string, seen: string): number {
  let i = 0;
  for (const c of seen) {
    if (c === PIECE) {
      PIECES.lastIndex = i;
      const m = PIECES.exec(source);
      if (m) i = m.index + m[0].length;
      continue;
    }
    // The address of a link is not text.
    const skip = /^[*_~=`]*\]\([^)\s]*(?:\s+"[^"]*")?\)/.exec(source.slice(i));
    const at = source.indexOf(c, skip ? i + skip[0].length : i);
    if (at >= 0) i = at + 1;
  }
  return i;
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

/** The text a click is in front of. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const at = doc.caretPositionFromPoint?.(x, y);
  if (at) return { node: at.offsetNode, offset: at.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** The last piece of text in `el` that starts above `y`, for a click between lines or next to them. */
function nearest(el: HTMLElement, y: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  for (const line of el.querySelectorAll<HTMLElement>('[data-line]')) {
    if (!line.querySelector('[data-line]') && (!best || line.getBoundingClientRect().top <= y)) best = line;
  }
  return best;
}

/** Where a click in a drawn block is in the Markdown, and how high on the screen that line is. */
function placeOf(view: EditorView, el: HTMLElement, e: MouseEvent): { pos: number; y: number } {
  const { state } = view;
  const first = state.doc.lineAt(view.posAtDOM(el)).number;
  const line = (n: number) => state.doc.line(Math.min(state.doc.lines, Math.max(1, n)));
  const caret = caretAt(e.clientX, e.clientY);
  const at = caret && el.contains(caret.node) ? (caret.node instanceof Element ? caret.node : caret.node.parentElement) : null;
  const near = (e.target as HTMLElement).closest<HTMLElement>('.callout') ?? el;
  let block = at?.closest<HTMLElement>('[data-line]') ?? null;
  const exact = !!block && el.contains(block) && near.contains(block) && !block.classList.contains('callout') && !at!.closest('.md-gap');
  if (!exact) block = nearest(near, e.clientY);
  if (!block) return { pos: textStart(state, line(first)), y: e.clientY };

  let n = first + Number(block.dataset.line);
  let y = block.getBoundingClientRect().top;
  if (block.tagName === 'TABLE') {
    const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('td, th');
    const row = (cell?.closest('tr') as HTMLTableRowElement | null)?.rowIndex ?? 0;
    const l = line(n + (row ? row + 1 : 0));
    const start = quoteMarks(state, l).end;
    return { pos: Math.min(l.to, start + cellStart(l.text.slice(start - l.from), cell?.cellIndex ?? 0)), y: cell?.getBoundingClientRect().top ?? y };
  }

  /** What is shown before the click, from the last line break on. */
  let seen = '';
  if (exact && caret) {
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; ) {
      if (node instanceof Element) {
        if (node === caret.node && !node.childNodes.length) break;
        if (node.tagName === 'BR') {
          n++;
          seen = '';
        } else if (node.matches('.wikilink, .katex, .md-due, .cm-embed, [data-file], img, video, audio, iframe')) {
          if (node.contains(caret.node)) break;
          seen += PIECE;
          // Not what is in it.
          while (node && !node.nextSibling) node = node.parentNode === block ? null : node.parentNode;
          node = (node && node.nextSibling) as Node | null;
          if (!node) break;
          walk.currentNode = node;
          continue;
        }
      } else if (node === caret.node) {
        seen += node.textContent!.slice(0, caret.offset);
        break;
      } else seen += node.textContent;
      node = walk.nextNode();
    }
    const range = document.createRange();
    range.setStart(caret.node, caret.offset);
    y = range.getClientRects()[0]?.top ?? e.clientY - 10;
  }
  if (block.tagName === 'PRE') {
    const lines = seen.split('\n');
    const shown = block.textContent!.split('\n')[lines.length - 1] ?? '';
    const l = line(n + lines.length);
    return { pos: Math.min(l.to, Math.max(l.from, l.to - shown.length + lines.at(-1)!.length)), y };
  }
  const l = line(n);
  let start = textStart(state, l);
  if (block.classList.contains('callout-title')) start += parseCallout(l.text.slice(start - l.from))?.mark ?? 0;
  start += /^#+[ \t]+/.exec(l.text.slice(start - l.from))?.[0].length ?? 0;
  return { pos: start + sourceColumn(l.text.slice(start - l.from), seen), y };
}

// ------------------------------------------------------------ widgets

/** Rendered Markdown by its text, until something it shows changes. */
const rendered = new Map<string, string>();
function render(src: string): string {
  let html = rendered.get(src);
  if (html === undefined) {
    if (rendered.size > 200) rendered.clear();
    rendered.set(src, (html = renderMarkdown(src, resolve, { note: true, kinds: linkResolver.kinds, lines: true })));
  }
  return html;
}

/** How tall a block was the last time, so the page below it doesn't move when it comes into view again. */
const heights = new Map<string, number>();

/** Rendered Markdown in place of its lines. A click puts the cursor where you clicked; links and boxes work without opening it. */
class DrawnWidget extends Html {
  private src: string;
  private guess: number;
  constructor(src: string, className: string, guess: number) {
    super(render(src), render(src), className, true);
    this.src = src;
    this.guess = guess;
  }
  get estimatedHeight() {
    return heights.get(this.src) ?? this.guess;
  }
  private measure(el: HTMLElement, view: EditorView) {
    view.requestMeasure({ key: this, read: () => void (el.offsetHeight && heights.set(this.src, el.offsetHeight)) });
  }
  private fill(el: HTMLElement, view: EditorView) {
    const size = () => this.measure(el, view);
    fillEmbeds(el, size);
    for (const m of el.querySelectorAll('img, video, iframe')) m.addEventListener(m.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', size);
    size();
  }
  toDOM(view: EditorView) {
    const el = super.toDOM(view);
    this.fill(el, view);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const on = e.target as HTMLElement;
      if (on.closest('button, video, audio, iframe')) return;
      e.preventDefault();
      if (on.closest('a, input')) return;
      const { pos, y } = placeOf(view, el, e);
      view.focus();
      view.dispatch({ selection: e.shiftKey ? { anchor: view.state.selection.main.anchor, head: pos } : { anchor: pos }, effects: setFocused.of(true), annotations: keepAt.of(y) });
    });
    el.addEventListener('click', (e) => {
      const box = (e.target as HTMLElement).closest('input');
      if (!box) return void followLink(view, e);
      // The box shows what the text says, once it says so.
      e.preventDefault();
      const n = Number(box.closest<HTMLElement>('[data-line]')?.dataset.line);
      setTimeout(() => toggleTask(view, view.state.doc.lineAt(view.posAtDOM(el)).number + n));
    });
    return el;
  }
  updateDOM(el: HTMLElement, view: EditorView, from: Html) {
    if (!(from instanceof DrawnWidget) || from.className !== this.className) return false;
    const boxes = () => [...el.querySelectorAll('input')];
    const at = boxes().indexOf(document.activeElement as HTMLInputElement);
    el.innerHTML = this.html;
    if (at >= 0) boxes()[at]?.focus();
    this.fill(el, view);
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

// ------------------------------------------------------------ which ones are drawn

/** A block is drawn on its own when it has whole lines to itself. */
export const ownLines = (doc: Text, node: SyntaxNode) => !doc.sliceString(doc.lineAt(node.from).from, node.from).trim();

/** The coloured block that a quote is, if it is one. */
export function calloutAt(doc: Text, quote: { from: number }): Callout | null {
  const first = doc.lineAt(quote.from);
  return parseCallout(first.text.slice(quote.from - first.from).replace(/^> ?/, ''));
}

interface Blocks {
  deco: DecorationSet;
  /** What is drawn instead of its lines. */
  drawn: Array<{ from: number; to: number }>;
}

/** The cursor is in it, or a selection starts or ends there. One that goes over all of it leaves it as it is. */
function open(state: EditorState, from: number, to: number): boolean {
  const inside = (pos: number) => pos > from && pos < to;
  return state.field(focused) && state.selection.ranges.some((r) => (r.empty ? r.head >= from && r.head <= to : inside(r.from) || inside(r.to)));
}

/** Block widgets change line heights, so CodeMirror wants them from a state field. */
function draw(state: EditorState): Blocks {
  const { doc } = state;
  const out: Array<Range<Decoration>> = [];
  const drawn: Blocks['drawn'] = [];
  const tree = ensureSyntaxTree(state, doc.length, 60) ?? syntaxTree(state);
  /** The space over it, when there is no blank line there. */
  const over = (from: number) => overClass(spaceOver(state, doc.lineAt(from).number));
  const put = (from: number, to: number, widget: Html) => {
    out.push(Decoration.replace({ widget, block: true }).range(from, to));
    drawn.push({ from, to });
  };

  // Coloured blocks that follow each other and say the same width.
  const runs: Array<{ width?: string; from: number; to: number; count: number }> = [];
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    const width = n.name === 'Blockquote' && doc.lineAt(n.from).from === n.from ? calloutAt(doc, n)?.width : undefined;
    const run = runs.at(-1);
    if (width && run?.width === width) Object.assign(run, { to: n.to, count: run.count + 1 });
    else runs.push({ width, from: n.from, to: n.to, count: 1 });
  }
  for (const { width, from, to, count } of runs) {
    if (count < 2 || open(state, from, to)) continue;
    const rows = (to - from) / 60 + count * 2;
    put(from, to, new DrawnWidget(doc.sliceString(from, to), `cm-l-cols prose-cabinet md-note ${over(from)}`, (rows * 24) / (width === 'half' ? 2 : 3)));
  }

  tree.iterate({
    enter({ node }) {
      const { name, from, to } = node;
      if (name !== 'Table' && name !== 'BlockMath') return !['Paragraph', 'FencedCode', 'HTMLBlock'].includes(name) && !/Heading/.test(name);
      if (!ownLines(doc, node)) return false;
      const first = doc.lineAt(from);
      const last = doc.lineAt(to);
      const src = doc.sliceString(from, to);
      const active = open(state, first.from, last.to);
      if (name === 'Table') {
        if (!active) put(first.from, last.to, new DrawnWidget(src, `cm-l-table prose-cabinet md-note ${over(first.from)}`, (last.number - first.number) * 31));
        return false;
      }
      const tex = src.replace(/^\$\$/, '').replace(/\$\$$/, '');
      if (!tex.trim()) return false;
      const widget = (space = '') => new Html(src, mathHtml(tex, true), `cm-l-math md-math ${space}`, true);
      if (active) out.push(Decoration.widget({ widget: widget(), block: true, side: 1 }).range(last.to));
      else put(first.from, last.to, widget(over(first.from)));
      return false;
    },
  });
  return { deco: Decoration.set(out, true), drawn };
}

const blocks = StateField.define<Blocks>({
  create: draw,
  update(value, tr) {
    const changed = tr.effects.some((e) => e.is(linksChanged));
    if (changed) rendered.clear();
    return changed || tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setFocused)) || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? draw(tr.state) : value;
  },
  provide: (f) => EditorView.decorations.from(f, (b) => b.deco),
});

// ------------------------------------------------------------ opening and closing them without the page moving

function scrollerOf(view: EditorView): Element {
  for (let el = view.dom.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * Apply transactions. When that opens or closes a block, the line you are on stays where it is on the screen:
 * the one that was clicked, or else the one the cursor goes to or comes from.
 */
export function steady(trs: readonly Transaction[], view: EditorView) {
  const last = trs.at(-1);
  const was = view.state.field(blocks, false)?.drawn;
  const now = last?.state.field(blocks, false)?.drawn;
  const not = (b: { from: number; to: number }, list: Blocks['drawn']) => !list.some((o) => o.from === b.from && o.to === b.to);
  const toggled = was && now && !trs.some((t) => t.docChanged) ? [...was.filter((b) => not(b, now)), ...now.filter((b) => not(b, was))] : [];
  if (!toggled.length) return view.update(trs);

  const box = scrollerOf(view);
  const page = box === document.scrollingElement;
  const top = page ? 0 : box.getBoundingClientRect().top;
  const bottom = page ? window.innerHeight : box.getBoundingClientRect().bottom;
  const head = last!.state.selection.main.head;
  let pos = head;
  let y = trs.map((t) => t.annotation(keepAt)).find((v) => v !== undefined);
  if (y === undefined) {
    const shown = view.viewportLineBlocks.filter((b) => b.top + view.documentTop >= top).map((b) => b.from);
    for (const p of [head, view.state.selection.main.head, ...shown]) {
      if (toggled.some((b) => p >= b.from && p <= b.to)) continue;
      const at = view.coordsAtPos(p)?.top;
      if (at === undefined || at < top || at > bottom) continue;
      pos = p;
      y = at;
      break;
    }
  }
  view.update(trs);
  const after = view.coordsAtPos(pos);
  if (y === undefined || !after) return;
  box.scrollTop += after.top - y;
  // The cursor itself has to stay in sight.
  const caret = last!.scrollIntoView ? view.coordsAtPos(head) : null;
  if (caret && caret.top < top) box.scrollTop -= top - caret.top + 5;
  else if (caret && caret.bottom > bottom) box.scrollTop += caret.bottom - bottom + 5;
}

/** Up and down go to the next line, over the space between blocks, also when it is in a block that is drawn. */
const step = (forward: boolean) => (view: EditorView) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || !main.empty) return false;
  const { doc } = state;
  const by = forward ? 1 : -1;
  const here = doc.lineAt(main.head).number;
  let to = view.moveVertically(main, forward);
  if (doc.lineAt(to.head).number === here) return false;
  let next = here + by;
  while (next > 1 && next < doc.lines && isSpace(state, next)) next += by;
  const line = doc.line(next);
  const isDrawn = state.field(blocks).drawn.some((b) => line.from >= b.from && line.from <= b.to);
  for (let i = 0; i < 3 && !isDrawn && by * (next - doc.lineAt(to.head).number) > 0; i++) to = view.moveVertically(to, forward);
  // Further than that, or something that is drawn: to the start of the line, and the same place in the one after it.
  const exact = !isDrawn && doc.lineAt(to.head).number === next;
  if (exact && Math.abs(next - here) === 1) return false;
  const range = exact ? to : EditorSelection.cursor(textStart(state, line), 1, undefined, to.goalColumn);
  view.dispatch({ selection: EditorSelection.single(range.head).replaceRange(range), scrollIntoView: true, userEvent: 'select' });
  return true;
};

export const drawnBlocks = [
  blocks,
  // Before the keys every editor has.
  Prec.high(
    keymap.of([
      { key: 'ArrowDown', run: step(true) },
      { key: 'ArrowUp', run: step(false) },
    ]),
  ),
];
