import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { api } from '../lib/api.ts';
import { toast } from '../lib/store.ts';

class Uploading extends WidgetType {
  readonly name: string;
  constructor(name: string) {
    super();
    this.name = name;
  }
  eq(o: Uploading) {
    return o.name === this.name;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-uploading';
    el.textContent = `Adding ${this.name}…`;
    return el;
  }
}

const start = StateEffect.define<{ id: object; pos: number; name: string }>({ map: (v, m) => ({ ...v, pos: m.mapPos(v.pos) }) });
const stop = StateEffect.define<object>();

const uploads = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(start)) next = next.update({ add: [Decoration.widget({ widget: new Uploading(e.value.name), side: 1, id: e.value.id }).range(e.value.pos)] });
      else if (e.is(stop)) next = next.update({ filter: (_f, _t, d) => d.spec.id !== e.value });
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function positionOf(state: EditorState, id: object): number | null {
  let pos: number | null = null;
  state.field(uploads).between(0, state.doc.length, (from, _to, d) => {
    if (d.spec.id === id) pos = from;
  });
  return pos;
}

const SHOWN = /\.(png|jpe?g|gif|webp|avif|svg|heic|pdf|mp3|m4a|ogg|oga|opus|wav|mp4|m4v|webm|mov)$/i;

/** Store files in the library and embed them at `pos`, in order. You can keep typing meanwhile. */
export async function insertFiles(view: EditorView, files: File[], pos: number) {
  for (const file of files) {
    const id = {};
    view.dispatch({ effects: start.of({ id, pos: Math.min(pos, view.state.doc.length), name: file.name }) });
    try {
      const form = new FormData();
      form.append('file', file, file.name || 'pasted-image.png');
      const { path } = await api<{ path: string }>('/api/notes/attachments', { method: 'POST', body: form });
      const at = positionOf(view.state, id);
      if (at === null) continue;
      const line = view.state.doc.lineAt(at);
      const text = SHOWN.test(path) ? `![[${path}]]` : `[[${path}|${file.name.replace(/[[\]|]/g, ' ')}]]`;
      // Its own line when it follows other text, and a fresh line after it to keep writing on.
      const insert = `${line.from < at ? '\n' : ''}${text}\n`;
      view.dispatch({ changes: { from: at, insert }, effects: stop.of(id), selection: view.state.selection.main.head === at ? { anchor: at + insert.length } : undefined, userEvent: 'input.paste' });
      pos = at + insert.length;
    } catch (e) {
      view.dispatch({ effects: stop.of(id) });
      toast(`Couldn’t add ${file.name}: ${(e as Error).message}`, { tone: 'error', ms: 8000 });
    }
  }
}

export function pickFiles(view: EditorView, accept = '') {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = accept;
  input.onchange = () => void insertFiles(view, [...(input.files ?? [])], view.state.selection.main.head);
  input.click();
}

/** Paste and drop files, and paste an address over selected words to link them. */
export const fileDrops = [
  uploads,
  EditorView.domEventHandlers({
    paste(e, view) {
      const dt = e.clipboardData;
      if (!dt) return false;
      const files = [...dt.files];
      const text = dt.getData('text/plain').trim();
      // Spreadsheets put a picture of the cells next to the text: the text is what was meant.
      if (files.length && (!text || files.some((f) => text.includes(f.name)))) {
        e.preventDefault();
        void insertFiles(view, files, view.state.selection.main.head);
        return true;
      }
      const { from, to } = view.state.selection.main;
      if (from !== to && /^https?:\/\/\S+$/.test(text) && !/\n/.test(view.state.sliceDoc(from, to))) {
        e.preventDefault();
        const link = `[${view.state.sliceDoc(from, to)}](${text})`;
        view.dispatch({ changes: { from, to, insert: link }, selection: { anchor: from + link.length }, userEvent: 'input.paste' });
        return true;
      }
      return false;
    },
    drop(e, view) {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return false;
      e.preventDefault();
      void insertFiles(view, files, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length);
      return true;
    },
  }),
];
