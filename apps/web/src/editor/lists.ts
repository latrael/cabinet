// Enter, Backspace and Tab in lists and quotes. A list ends when you leave it, and only Tab indents.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { countColumn, EditorSelection, type ChangeSpec, type EditorState, type Line, type StateCommand, type Transaction } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';

/** Quote marks, indent, list marker, the space after it, checkbox, text. */
const LINE = /^((?: {0,3}> ?)*)([ \t]*)(?:([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\](?:[ \t]+|$))?)?(.*)$/;

interface Row {
  line: Line;
  quote: string;
  lead: string;
  /** Columns before the marker or the text, after the quote marks. */
  indent: number;
  /** `-`, `*`, `+`, `1.` or `1)`; empty when the line starts no item. */
  mark: string;
  gap: string;
  box: string;
  text: string;
  /** Characters before the text. */
  start: number;
  /** The column where the item's text starts. What belongs to the item is indented this far. */
  inner: number;
  /** The item this line is in. */
  owner: Row | null;
  /** The item before this one in the same list. */
  prev: Row | null;
}

const spaces = (n: number) => ' '.repeat(Math.max(0, n));
/** The quote marks without the innermost one. */
const outerQuote = (quote: string) => /^(.*> ?) *> ?$/.exec(quote)?.[1] ?? '';
const depthOfQuote = (quote: string) => quote.replace(/[^>]/g, '').length;
const blank = (r: Row) => !r.mark && !r.text.trim();
const tree = (state: EditorState, to: number) => ensureSyntaxTree(state, to, 100) ?? syntaxTree(state);

/** In code, an equation or HTML, where a dash is just a dash. */
function inSource(state: EditorState, pos: number, side: -1 | 1 = -1): boolean {
  for (let n: ReturnType<typeof syntaxTree>['topNode'] | null = tree(state, pos).resolveInner(pos, side); n; n = n.parent) {
    if (/^(?:FencedCode|BlockMath|HTMLBlock|CommentBlock|Table)$/.test(n.name)) return true;
  }
  return false;
}

function read(state: EditorState, line: Line): Row {
  const m = LINE.exec(line.text)!;
  const [, quote, lead, , gap = '', box = ''] = m;
  let [, , , mark = '', , , text] = m;
  const at = quote.length + lead.length;
  const indent = countColumn(lead, 4);
  // An item indented too far is plain text to Markdown. It still counts here, so Shift-Tab can bring it back.
  if (mark && tree(state, line.to).resolveInner(line.from + at, 1).name !== 'ListMark' && (!indent || inSource(state, line.from + at, 1))) {
    mark = '';
    text = line.text.slice(at);
  }
  const width = countColumn(gap, 4);
  return {
    line,
    quote,
    lead,
    indent,
    mark,
    gap: mark ? gap : '',
    box: mark ? box : '',
    text,
    start: line.length - text.length,
    inner: indent + mark.length + (width <= 4 && (box || text) ? width : 1),
    owner: null,
    prev: null,
  };
}

/** The list around a line, with who belongs to whom. Only the line itself when it isn't in one. */
function rowsAround(state: EditorState, n: number): { rows: Row[]; at: number } {
  const { doc } = state;
  const here = read(state, doc.line(n));
  const rows = [here];
  const depth = depthOfQuote(here.quote);
  const inList = (r: Row) => depthOfQuote(r.quote) === depth && (r.mark || r.indent > 0 || blank(r));
  let at = 0;
  if (inList(here)) {
    for (let i = n - 1; i >= 1; i--, at++) {
      const r = read(state, doc.line(i));
      if (!inList(r)) break;
      rows.unshift(r);
    }
    for (let i = n + 1; i <= doc.lines; i++) {
      const r = read(state, doc.line(i));
      if (!inList(r)) break;
      rows.push(r);
    }
  }
  const open: Row[] = [];
  rows.forEach((r, i) => {
    if (blank(r)) {
      // A line just made with Shift-Enter has only its indent.
      if (r.indent && i && !blank(rows[i - 1])) r.owner = open.findLast((o) => o.inner <= r.indent) ?? null;
      return;
    }
    let prev: Row | null = null;
    while (open.length && r.indent < open.at(-1)!.inner) prev = open.pop()!;
    r.owner = open.at(-1) ?? null;
    if (!r.mark) return;
    r.prev = prev;
    open.push(r);
  });
  return { rows, at };
}

const numbered = (mark: string) => /\d/.test(mark);
const sameKind = (a: string, b: string) => (numbered(a) ? numbered(b) && a.at(-1) === b.at(-1) : a === b);
const after = (mark: string) => (numbered(mark) ? `${parseInt(mark, 10) + 1}${mark.at(-1)}` : mark);
/** The start of the item after this one. */
const nextItem = (r: Row) => r.quote + r.lead + after(r.mark) + (r.gap.length <= 4 ? r.gap : ' ') + (r.box ? '[ ] ' : '');

/** Dispatch a change, with the numbers of the list that follow it put right. */
function change(state: EditorState, dispatch: (tr: Transaction) => void, spec: ChangeSpec, userEvent: string, cursor?: number, from?: number) {
  let changes = state.changes(spec);
  const next = state.update({ changes, filter: false }).state;
  const selection = cursor === undefined ? state.selection.map(changes, 1) : EditorSelection.single(cursor);
  const { rows, at } = rowsAround(next, next.doc.lineAt(from === undefined ? selection.main.head : changes.mapPos(from, -1)).number);
  const fixes: Array<{ from: number; to: number; insert: string }> = [];
  rows.forEach((r, i) => {
    if (i < at || !numbered(r.mark) || !r.prev || !sameKind(r.prev.mark, r.mark)) return;
    if (parseInt(r.mark, 10) === 1 && blank(rows[i - 1])) return; // a new list
    const mark = after(r.prev.mark);
    if (mark === r.mark) return;
    const start = r.line.from + r.quote.length + r.lead.length;
    fixes.push({ from: start, to: start + r.mark.length, insert: mark });
    r.mark = mark;
  });
  const fix = next.changes(fixes);
  changes = changes.compose(fix);
  dispatch(state.update({ changes, selection: selection.map(fix, 1), scrollIntoView: true, userEvent }));
  return true;
}

/** Where the cursor is, when it is one plain cursor outside code. */
function place(state: EditorState, selected = false) {
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || state.readOnly || (!selected && !main.empty) || inSource(state, main.from)) return null;
  const line = state.doc.lineAt(main.from);
  const { rows, at } = rowsAround(state, line.number);
  return { from: main.from, to: main.to, line, rows, at, row: rows[at], col: main.from - line.from };
}

/** Enter: the next item, or out of the list when this one is empty. */
export const enter: StateCommand = ({ state, dispatch }) => {
  const p = place(state, true);
  if (!p) return false;
  const { row, rows, at, line, from, to, col } = p;
  const { doc } = state;
  const item = row.mark ? row : row.owner;
  /** Replace the whole line. */
  const become = (text: string, before = '', behind = '') => change(state, dispatch, { from: line.from, to: line.to, insert: before + text + behind }, 'input', line.from + before.length + text.length);
  /** A new line that starts with `start`; spaces around the cursor don't come along. */
  const go = (start: string) => {
    const left = /[ \t]*$/.exec(line.text.slice(Math.min(row.start, col), col))![0].length;
    const right = /^[ \t]*/.exec(doc.sliceString(to, doc.lineAt(to).to))![0].length;
    return change(state, dispatch, { from: from - left, to: to + right, insert: state.lineBreak + start }, 'input', from - left + 1 + start.length);
  };

  if (item) {
    if (row.mark && col < row.start) return false;
    if (row.text.trim() || from !== to) return go(nextItem(item));
    if (!row.mark) return become(nextItem(item));
    if (row.owner) return become(nextItem(row.owner));
    // Out of the list. Blank lines around it keep the text its own paragraph in every Markdown app.
    const gap = row.quote.trimEnd();
    const near = (r: Row | undefined) => r && !blank(r);
    return become(row.quote, near(rows[at - 1]) ? gap + state.lineBreak : '', near(rows[at + 1]) ? state.lineBreak + gap : '');
  }
  if (row.quote) {
    if (col < row.quote.length) return false;
    if (row.text.trim() || from !== to) return go(row.quote.replace(/>$/, '> '));
    const outer = outerQuote(row.quote);
    const above = line.number > 1 ? read(state, doc.line(line.number - 1)) : null;
    const joined = above && depthOfQuote(above.quote) === depthOfQuote(row.quote) && !blank(above);
    return become(outer, joined ? outer.trimEnd() + state.lineBreak : '');
  }
  return false;
};

/** Enter on a line of only spaces takes them away, so an indent is as easy to leave as a list. */
const clearSpaces: StateCommand = ({ state, dispatch }) => {
  const p = place(state);
  if (!p || !p.line.length || p.line.text.trim() || p.row.owner) return false;
  dispatch(state.update({ changes: { from: p.line.from, to: p.line.to }, scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Shift-Enter: another line in the same item or quote. */
export const softBreak: StateCommand = ({ state, dispatch }) => {
  const p = place(state, true);
  if (!p) return false;
  const { row, from, to, col } = p;
  const item = row.mark ? row : row.owner;
  if ((!item && !row.quote) || col < row.start) return false;
  const start = row.quote.replace(/>$/, '> ') + (item ? spaces(item.inner) : '');
  return change(state, dispatch, { from, to, insert: state.lineBreak + start }, 'input', from + 1 + start.length);
};

/** Backspace right before the text of an item: a level out, then plain text. Never spaces in place of the bullet. */
export const backspace: StateCommand = ({ state, dispatch }) => {
  const p = place(state);
  if (!p) return false;
  const { row, line, from, col } = p;
  const { doc } = state;
  if (row.mark && col === row.start) {
    if (row.owner) return move(-1)({ state, dispatch });
    return change(state, dispatch, { from: line.from + row.quote.length, to: from }, 'delete.backward', line.from + row.quote.length);
  }
  if (!row.mark && row.owner && row.lead && col === row.start) {
    // Joins the line above; a blank line between them goes first.
    const above = doc.line(line.number - 1);
    return above.text.trim()
      ? change(state, dispatch, { from: above.to, to: from }, 'delete.backward', above.to)
      : change(state, dispatch, { from: above.from, to: line.from }, 'delete.backward', from - (line.from - above.from));
  }
  if (!row.mark && row.quote && col === row.quote.length) {
    const outer = outerQuote(row.quote).length;
    return change(state, dispatch, { from: line.from + outer, to: from }, 'delete.backward', line.from + outer);
  }
  return false;
};

/** Delete at the end of a line joins the next one without its marker. */
export const deleteForward: StateCommand = ({ state, dispatch }) => {
  const p = place(state);
  if (!p || p.from !== p.line.to || p.line.number === state.doc.lines || !p.line.text.trim()) return false;
  const below = state.doc.line(p.line.number + 1);
  const start = textStart(state, below);
  return start > below.from && change(state, dispatch, { from: p.from, to: start }, 'delete.forward', p.from);
};

/** Tab (1) and Shift-Tab (-1): move items, with what is under them, one level in or out. */
export function move(dir: 1 | -1): StateCommand {
  return ({ state, dispatch }) => {
    const { main, ranges } = state.selection;
    if (ranges.length > 1 || state.readOnly || inSource(state, main.from)) return false;
    const first = state.doc.lineAt(main.from).number;
    const last = state.doc.lineAt(main.to).number;
    const { rows, at } = rowsAround(state, first);
    const under = (r: Row, top: Row): boolean => !!r.owner && (r.owner === top || under(r.owner, top));
    const picked: Row[] = [];
    for (const r of rows.slice(at, at + last - first + 1)) {
      const item = r.mark ? r : r.owner;
      if (item && !picked.some((p) => p === item || under(item, p))) picked.push(item);
    }
    if (!picked.length) return false;

    const to = new Map<Row, { indent: number; mark: string }>();
    for (const r of picked) {
      if (dir < 0) {
        if (r.owner) to.set(r, { indent: r.owner.indent, mark: after(r.owner.mark) });
        else if (r.indent) to.set(r, { indent: 0, mark: r.mark });
      } else if (r.prev && to.has(r.prev)) {
        to.set(r, { indent: to.get(r.prev)!.indent, mark: numbered(r.mark) ? after(to.get(r.prev)!.mark) : r.mark });
      } else if (r.prev && !picked.includes(r.prev)) {
        // Next to the items that are there already, or four spaces in.
        const near = rows.findLast((x) => x.mark && x.owner === r.prev);
        to.set(r, near ? { indent: near.indent, mark: after(near.mark) } : { indent: Math.max(r.prev.indent + 4, r.prev.inner), mark: numbered(r.mark) ? `1${r.mark.at(-1)}` : r.mark });
      }
    }
    // The first item of a list has nothing to go under, so it stays where it is.
    if (!to.size) return true;

    const changes: ChangeSpec[] = [];
    for (const [top, goal] of to) {
      for (const r of rows) {
        if (r !== top && !under(r, top)) continue;
        const start = r.line.from + r.quote.length;
        changes.push({ from: start, to: start + r.lead.length, insert: spaces(r.indent + goal.indent - top.indent) });
        if (r === top && goal.mark !== r.mark) changes.push({ from: start + r.lead.length, to: start + r.lead.length + r.mark.length, insert: goal.mark });
      }
    }
    return change(state, dispatch, changes, dir > 0 ? 'input.indent' : 'delete.dedent', undefined, [...to.keys()][0].line.from);
  };
}

/** The quote marks at the start of a line: how many there are, and where they end. In code a `>` is just a `>`. */
export function quoteMarks(state: EditorState, line: Line): { depth: number; end: number } {
  let depth = 0;
  let end = line.from;
  for (let m; (m = /^ {0,3}> ?/.exec(line.text.slice(end - line.from))); depth++) {
    if (syntaxTree(state).resolveInner(end + m[0].indexOf('>'), 1).name !== 'QuoteMark') break;
    end += m[0].length;
  }
  return { depth, end };
}

/** Where the text of a line starts, after the quote marks, indent, bullet or checkbox that the live editor draws. */
export function textStart(state: EditorState, line: Line): number {
  const { end } = quoteMarks(state, line);
  const [, , lead, mark, , , text] = LINE.exec(line.text.slice(end - line.from))!;
  const node = (at: number) => syntaxTree(state).resolveInner(at, 1);
  if (mark && node(end + lead.length).name === 'ListMark') return line.to - text.length;
  if (!lead || end + lead.length === line.to) return end;
  let inItem = false;
  for (let n: ReturnType<typeof node> | null = node(end + lead.length); n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'BlockMath') return end;
    if (n.name === 'ListItem' && n.from < line.from) inItem = true;
  }
  return inItem ? end + lead.length : end;
}

/** The start of the line is the start of its text, not a place before the bullet. */
function toTextStart(extend: boolean) {
  return (view: EditorView): boolean => {
    const { main, ranges } = view.state.selection;
    if (ranges.length > 1) return false;
    const line = view.state.doc.lineAt(main.head);
    const start = textStart(view.state, line);
    if (start === line.from || main.head < start || view.moveToLineBoundary(main, false).head > start) return false;
    view.dispatch({ selection: extend ? EditorSelection.single(main.anchor, start) : EditorSelection.single(start), scrollIntoView: true, userEvent: 'select' });
    return true;
  };
}

export const listKeys = keymap.of([
  { key: 'Enter', run: enter, shift: softBreak },
  { key: 'Backspace', run: backspace },
  { key: 'Delete', run: deleteForward },
  { key: 'Tab', run: move(1), shift: move(-1) },
]);

/** For the live editor, which draws the bullets. */
export const liveListKeys = keymap.of([
  { key: 'Enter', run: clearSpaces },
  { key: 'Home', run: toTextStart(false), shift: toTextStart(true) },
  { mac: 'Cmd-ArrowLeft', run: toTextStart(false), shift: toTextStart(true) },
  { mac: 'Ctrl-a', run: toTextStart(false), shift: toTextStart(true) },
]);
