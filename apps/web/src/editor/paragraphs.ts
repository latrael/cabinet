// Enter, Backspace and Delete in plain text. Enter starts a new paragraph, with the blank line between the two that
// Markdown wants; what joins them again takes that line along. Shift-Enter is a line break.

import { syntaxTree } from '@codemirror/language';
import type { EditorState, StateCommand } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { textStart } from './lists.ts';
import { inSource, isSpace, spaceOver } from './spacing.ts';

const isBlank = (state: EditorState, n: number) => n >= 1 && n <= state.doc.lines && !state.doc.line(n).text.trim();
const isText = (state: EditorState, n: number) => n >= 1 && n <= state.doc.lines && !!state.doc.line(n).text.trim();
const blockAt = (state: EditorState, pos: number, side: -1 | 1): SyntaxNode | null => {
  let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side);
  while (n?.parent?.parent) n = n.parent;
  return n?.parent ? n : null;
};

/** After the marks that end right here: Enter in `**bold|**` comes after the bold. */
function pastMarks(state: EditorState, pos: number): number {
  for (;;) {
    const n = syntaxTree(state).resolveInner(pos, 1);
    if (!/^(?:Emphasis|Strikethrough|Highlight|Code)Mark$/.test(n.name) || n.from !== pos || n.parent?.name === 'FencedCode' || n.to !== n.parent?.to) return pos;
    pos = n.to;
  }
}

/** The end of code or an equation that is closed: what comes next is not in it. */
function closes(state: EditorState, pos: number): boolean {
  const n = blockAt(state, pos, -1);
  if (!n || n.to !== pos) return false;
  return n.name === 'FencedCode' ? n.getChildren('CodeMark').length > 1 : n.name === 'BlockMath' && /\S\s*\$\$$/.test(state.sliceDoc(n.from, n.to));
}

/** Enter: a new paragraph. On an empty line, one more of those. */
export const newParagraph: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  const { doc } = state;
  if (ranges.length > 1 || state.readOnly) return false;
  if ((inSource(state, main.from) && !(main.empty && closes(state, main.from))) || (!main.empty && inSource(state, main.to))) return false;
  const line = doc.lineAt(main.from);
  // Lists and quotes have their own.
  if (textStart(state, line) > line.from) return false;

  const n = line.number;
  const at = main.empty ? pastMarks(state, main.from) : main.from;
  const end = main.empty ? at : main.to;
  const last = doc.lineAt(end);
  const before = doc.sliceString(line.from, at);
  const after = doc.sliceString(end, last.to);
  const put = (from: number, to: number, insert: string, cursor: number) => {
    dispatch(state.update({ changes: { from, to, insert }, selection: { anchor: from + cursor }, scrollIntoView: true, userEvent: 'input' }));
    return true;
  };

  if (!before.trim()) {
    // In the space between two blocks: a line there, with space on both sides.
    if (!after.trim()) return isSpace(state, n) ? put(line.from, last.to, '\n\n', 1) : put(line.from, last.to, '\n', 1);
    // Before the text: a whole empty line comes over it. One or two blank lines don't add up to one more.
    let blank = 0;
    while (isBlank(state, n - 1 - blank)) blank++;
    const lines = blank === 2 || (!blank && spaceOver(state, n)) ? 2 : 1;
    return put(line.from, end, '\n'.repeat(lines), lines);
  }
  const from = at - /\s*$/.exec(before)![0].length;
  const to = end + /^\s*/.exec(after)![0].length;
  // What is right under it gets its space too.
  return put(from, to, !after.trim() && isText(state, last.number + 1) ? '\n\n\n' : '\n\n', 2);
};

/** A heading is one line, so Shift-Enter is Enter there. */
const underHeading: StateCommand = (target) => {
  const { state } = target;
  return /^ATXHeading/.test(blockAt(state, state.doc.lineAt(state.selection.main.head).from, 1)?.name ?? '') && newParagraph(target);
};

/** Where the text of a line starts that is joined to another one: a heading leaves its marks behind. */
const joined = (state: EditorState, n: number) => {
  const line = state.doc.line(n);
  const start = textStart(state, line);
  return start + (/^ATXHeading/.test(blockAt(state, start, 1)?.name ?? '') ? (/^ {0,3}#+[ \t]*/.exec(line.text)?.[0].length ?? 0) : 0);
};

/** Backspace at the start of a paragraph joins it to the one above. */
export const joinAbove: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  const n = line.number;
  if (ranges.length > 1 || !main.empty || state.readOnly || main.head !== line.from || !isBlank(state, n - 1) || !isText(state, n - 2)) return false;
  if (inSource(state, main.head, 1) || inSource(state, doc.line(n - 1).to)) return false;
  const above = doc.line(n - 2);
  const text = !!line.text.trim();
  // Nothing can be written behind a line across the page, so that goes. Code, tables and equations stay whole.
  const rule = text && blockAt(state, above.from, 1)?.name === 'HorizontalRule';
  if (text && !rule && inSource(state, above.to)) {
    dispatch(state.update({ selection: { anchor: above.to }, scrollIntoView: true, userEvent: 'select' }));
    return true;
  }
  const from = rule ? above.from : above.to;
  const to = !text ? line.to : rule ? line.from : joined(state, n);
  dispatch(state.update({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: 'delete.backward' }));
  return true;
};

/** Delete at the end of a paragraph joins the one below. */
export const joinBelow: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  const n = line.number;
  if (ranges.length > 1 || !main.empty || state.readOnly || main.head !== line.to || !line.text.trim() || !isBlank(state, n + 1) || !isText(state, n + 2)) return false;
  if (inSource(state, main.head) || inSource(state, doc.line(n + 1).to)) return false;
  const below = doc.line(n + 2);
  if (inSource(state, textStart(state, below), 1)) return true;
  const to = blockAt(state, below.from, 1)?.name === 'HorizontalRule' ? below.to : joined(state, n + 2);
  dispatch(state.update({ changes: { from: main.head, to }, selection: { anchor: main.head }, scrollIntoView: true, userEvent: 'delete.forward' }));
  return true;
};

export const paragraphKeys = keymap.of([
  { key: 'Enter', run: newParagraph, shift: underHeading },
  { key: 'Backspace', run: joinAbove },
  { key: 'Delete', run: joinBelow },
]);
