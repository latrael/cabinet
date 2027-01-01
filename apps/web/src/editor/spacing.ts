// The space between blocks while you write. It is the one the reading view has (see `blankLines` in markdown.ts):
// a blank line in the Markdown is as tall as that space, and where there is none the space is above the block.

import { syntaxTree } from '@codemirror/language';
import type { EditorState, Line } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { blankLines, isLabel, parseCallout, type Near, type Space } from '../lib/markdown.ts';
import { quoteMarks } from './lists.ts';

const NEAR: Record<string, Near> = { HorizontalRule: 'rule', FencedCode: 'block', Table: 'block', BlockMath: 'block' };

/** A quote at the top of the note that is a coloured block. */
function isCallout(state: EditorState, quote: SyntaxNode): boolean {
  if (quote.name !== 'Blockquote' || quote.parent?.parent) return false;
  const first = state.doc.lineAt(quote.from);
  return !!parseCallout(first.text.slice(quote.from - first.from).replace(/^> ?/, ''));
}

/** What gives something space over it (see `.cm-l-over` in embeds.css). */
export const overClass = (space: Space | null) => (space ? `cm-l-over cm-l-over-${space}` : '');

/** Code, tables, equations and HTML: lines in them are their own. */
export function inSource(state: EditorState, pos: number, side: -1 | 1 = -1): boolean {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
    if (/^(?:FencedCode|BlockMath|HTMLBlock|CommentBlock|Table)$/.test(n.name)) return true;
  }
  return false;
}

/** How many quotes a blank line is in. Null when something is on it, or it is part of some code. */
function blankIn(state: EditorState, n: number): number | null {
  const { doc } = state;
  if (n < 1 || n > doc.lines) return null;
  const l = doc.line(n);
  return /[^\s>]/.test(l.text) || inSource(state, l.to) ? null : quoteMarks(state, l).depth;
}

/** Where the `nth` quote mark of a line is, from 0. */
function markAt(line: Line, nth: number): number {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = line.text.indexOf('>', at + 1);
  return line.from + at;
}

/** What is on a line, to someone who is in `depth` quotes. Null when those quotes don't go on there. */
function nearAt(state: EditorState, n: number, depth: number): Near | null {
  const { doc } = state;
  if (n < 1 || n > doc.lines) return null;
  const l = doc.line(n);
  const marks = quoteMarks(state, l);
  if (marks.depth < depth) return null;
  const text = l.text.slice(marks.end - l.from);
  const deeper = marks.depth > depth;
  let at: SyntaxNode | null = syntaxTree(state).resolveInner(deeper ? markAt(l, depth) : Math.min(l.to, marks.end + /^\s*/.exec(text)![0].length), 1);
  let near: Near = 'text';
  if (deeper) {
    while (at && at.name !== 'Blockquote') at = at.parent;
    if (at) near = isCallout(state, at) ? 'callout' : 'block';
    at = at?.parent ?? null;
  }
  for (; at; at = at.parent) {
    if (at.name === 'Blockquote') {
      // The title of a coloured block.
      if (depth === 1 && doc.lineAt(at.from).number === n && isCallout(state, at)) near = 'heading';
      break;
    }
    if (/^ATXHeading\d$/.test(at.name)) return 'heading';
    if (at.name === 'Paragraph' && isLabel(text)) near = 'label';
    else if (at.name === 'ListMark') near = 'list';
    // In a list, only headings have a space of their own.
    else if (at.name === 'ListItem') return near === 'list' ? near : 'text';
    else near = NEAR[at.name] ?? near;
  }
  return near;
}

/** The block of the note a line is in, or with `quote`, the one in that quote. */
function blockAt(state: EditorState, line: Line, quote?: SyntaxNode): SyntaxNode | null {
  const { from, to, text } = line;
  if (!quote) {
    let n: SyntaxNode | null = syntaxTree(state).resolveInner(from + /^\s*/.exec(text)![0].length, 1);
    while (n?.parent?.parent) n = n.parent;
    return n?.parent ? n : null;
  }
  for (let n = quote.firstChild; n; n = n.nextSibling) if (n.name !== 'QuoteMark' && n.to > from && n.from <= to) return n;
  return null;
}

/**
 * The space over a line that starts a block right under another one, without a blank line between them. Lines in
 * lists and in quotes are as close as they are written.
 */
export function spaceOver(state: EditorState, n: number): Space | null {
  const { doc } = state;
  if (n < 2 || n > doc.lines || blankIn(state, n) !== null || blankIn(state, n - 1) !== null) return null;
  const over = doc.line(n - 1);
  const line = doc.line(n);
  let above = blockAt(state, over);
  let here = blockAt(state, line);
  let depth = 0;
  if (here && above?.from === here.from && isCallout(state, here)) {
    const callout = here;
    // Its title has its own space.
    if (doc.lineAt(callout.from).number === n - 1) return null;
    depth = 1;
    above = blockAt(state, over, callout);
    here = blockAt(state, line, callout);
  }
  if (!above || !here) return null;
  const same = above.from === here.from;
  if (same && here.name !== 'Paragraph') return null;
  const up = /List$/.test(above.name) ? 'list' : nearAt(state, n - 1, depth);
  const near = nearAt(state, n, depth);
  if (same && up === near) return null;
  return (blankLines(0, up, near)[0] as Space | undefined) ?? null;
}

export interface BlankLines {
  from: number;
  to: number;
  /** How tall each is. */
  gaps: Array<Space | 'full'>;
  /** The space over the one the cursor is on, when it is right under a block. */
  over: Space | null;
}

/**
 * The blank lines around a blank one. Null when line `n` isn't blank. The line with the cursor on it is as good as
 * written: what is around it already has the space it will have when you type.
 */
export function blankRun(state: EditorState, n: number, cursor = 0): BlankLines | null {
  const { doc } = state;
  const depth = blankIn(state, n);
  if (depth === null) return null;
  let from = n;
  let to = n;
  while (blankIn(state, from - 1) === depth) from--;
  while (blankIn(state, to + 1) === depth) to++;
  const above = nearAt(state, from - 1, depth);
  const below = nearAt(state, to + 1, depth);
  if (cursor < from || cursor > to) return { from, to, gaps: blankLines(to - from + 1, above, below), over: null };

  let over: Space | null = null;
  if (cursor === from && above) {
    const block = blockAt(state, doc.line(from - 1));
    const line = doc.line(from);
    const open = !depth || (depth === 1 && !!block && isCallout(state, block) && doc.lineAt(block.from).number < from - 1);
    // A line that is indented goes on with the item above.
    const list = !line.length && !!block && /List$/.test(block.name);
    over = open ? ((blankLines(0, list ? 'list' : above, 'text')[0] as Space | undefined) ?? null) : null;
  }
  return {
    from,
    to,
    gaps: [...(cursor > from ? blankLines(cursor - from, above, 'text') : []), 'full', ...(cursor < to ? blankLines(to - cursor, 'text', below) : [])],
    over,
  };
}

/** A blank line that is only the space between two blocks. The cursor passes over it. */
export function isSpace(state: EditorState, n: number): boolean {
  const run = blankRun(state, n);
  return !!run && run.gaps[n - run.from] !== 'full';
}
