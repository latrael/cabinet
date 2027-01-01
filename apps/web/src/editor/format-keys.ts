import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { toggleTask } from './live-base.ts';

/** Put a mark around the selection (or the cursor), or take it off when it is there already. */
function wrap(view: EditorView, mark: string): boolean {
  const n = mark.length;
  view.dispatch(
    view.state.changeByRange((r) => {
      const text = view.state.sliceDoc(r.from, r.to);
      const outside = view.state.sliceDoc(r.from - n, r.from) === mark && view.state.sliceDoc(r.to, r.to + n) === mark;
      // `*` next to another `*` belongs to bold, not italics.
      const clash = n === 1 && view.state.sliceDoc(r.from - 2, r.from) === mark + mark;
      if (outside && !clash) {
        return { changes: [{ from: r.from - n, to: r.from }, { from: r.to, to: r.to + n }], range: EditorSelection.range(r.from - n, r.to - n) };
      }
      if (text.length > 2 * n && text.startsWith(mark) && text.endsWith(mark)) {
        return { changes: { from: r.from, to: r.to, insert: text.slice(n, -n) }, range: EditorSelection.range(r.from, r.to - 2 * n) };
      }
      return { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], range: EditorSelection.range(r.from + n, r.to + n) };
    }),
    { userEvent: 'input.format' },
  );
  return true;
}

/** ⌘L: tick a task; a plain line or list item becomes a task first. */
function task(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const first = view.state.doc.lineAt(from).number;
  const last = view.state.doc.lineAt(to).number;
  const changes: ChangeSpec[] = [];
  for (let n = first; n <= last; n++) {
    // Ticking swaps one character for another, so positions collected so far stay right.
    if (toggleTask(view, n)) continue;
    const line = view.state.doc.line(n);
    const m = /^(\s*)([-*+]\s+)?/.exec(line.text)!;
    if (line.text.trim() || from === to) changes.push({ from: line.from + m[1].length, to: line.from + m[0].length, insert: '- [ ] ' });
  }
  if (changes.length) view.dispatch({ changes, userEvent: 'input.format' });
  return true;
}

export const formatKeys = keymap.of([
  { key: 'Mod-b', preventDefault: true, run: (v) => wrap(v, '**') },
  { key: 'Mod-i', preventDefault: true, run: (v) => wrap(v, '*') },
  { key: 'Mod-Shift-h', preventDefault: true, run: (v) => wrap(v, '==') },
  { key: 'Mod-Shift-x', preventDefault: true, run: (v) => wrap(v, '~~') },
  { key: 'Mod-Shift-m', preventDefault: true, run: (v) => wrap(v, '$') },
  { key: 'Mod-l', preventDefault: true, run: task },
]);
