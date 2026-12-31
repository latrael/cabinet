import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { startCompletion } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { TEMPLATES_FOLDER, type NotesTree } from '@cabinet/core/notes';
import { api, type ItemDetail } from '../lib/api.ts';
import { fillTemplate, isoDate } from '../notes/templates.ts';
import { pickFiles } from './upload.ts';

interface Command {
  label: string;
  hint: string;
  /** Other words that find it. */
  also?: string;
  /** Text to insert; `CURSOR` marks where the cursor goes. `line` items start on their own line. */
  text?: string | (() => string);
  line?: boolean;
  /** After a blank line: other apps take `---` right under text for a heading. */
  apart?: boolean;
  run?: (view: EditorView) => void;
}

const CURSOR = '‸';

const COMMANDS: Command[] = [
  { label: 'Heading 1', hint: '#', also: 'h1 title', text: '# ‸', line: true },
  { label: 'Heading 2', hint: '##', also: 'h2 section', text: '## ‸', line: true },
  { label: 'Heading 3', hint: '###', also: 'h3', text: '### ‸', line: true },
  { label: 'Bulleted list', hint: '-', also: 'ul unordered', text: '- ‸', line: true },
  { label: 'Numbered list', hint: '1.', also: 'ol ordered', text: '1. ‸', line: true },
  { label: 'Checklist', hint: '- [ ]', also: 'todo task checkbox', text: '- [ ] ‸', line: true },
  { label: 'Link to a note, folder or saved item', hint: '[[', also: 'reference backlink mention', text: '[[‸', run: (v) => void startCompletion(v) },
  { label: 'Show a note here', hint: '![[', also: 'embed transclude', text: '![[‸', run: (v) => void startCompletion(v) },
  { label: 'Picture, video, PDF or file', hint: 'upload', also: 'image photo audio attachment media embed', text: '', run: (v) => pickFiles(v) },
  { label: 'YouTube or Vimeo video', hint: '![](…)', also: 'embed video player', text: '![](‸)', line: true },
  { label: 'Equation', hint: '$$', also: 'math latex formula', text: '$$\n‸\n$$\n', line: true },
  { label: 'Inline equation', hint: '$x$', also: 'math latex formula', text: '$‸$' },
  { label: 'Table', hint: '| |', also: 'grid columns', text: '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| ‸ |  |  |\n|  |  |  |\n', line: true },
  { label: 'Callout', hint: '> [!note]', also: 'note tip warning box definition', text: '> [!note] Title\n> ‸', line: true },
  { label: 'Quote', hint: '>', also: 'blockquote', text: '> ‸', line: true },
  { label: 'Code block', hint: '```', also: 'snippet pre', text: '```\n‸\n```\n', line: true },
  { label: 'Divider', hint: '---', also: 'rule line hr separator', text: '---\n‸', line: true, apart: true },
  { label: 'Today’s date', hint: 'date', also: 'now day', text: () => isoDate() },
];

/** Replace `/query` with text and leave the cursor where the text marks it. */
function insert(view: EditorView, from: number, to: number, text: string, ownLine: boolean, apart: boolean) {
  const line = view.state.doc.lineAt(from);
  const under = line.number > 1 && !!view.state.doc.line(line.number - 1).text.trim();
  const lead = ownLine && view.state.sliceDoc(line.from, from).trim() ? (apart ? '\n\n' : '\n') : apart && under ? '\n' : '';
  const at = text.indexOf(CURSOR);
  const clean = text.replace(CURSOR, '');
  view.dispatch({ changes: { from, to, insert: lead + clean }, selection: { anchor: from + lead.length + (at >= 0 ? at : clean.length) }, userEvent: 'input.complete' });
}

/** Type `/` at the start of a line or after a space for a menu of everything a note can hold. */
export function slashCompletion(opts: { title: () => string; templates?: boolean }) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const m = ctx.matchBefore(/(?:^|\s)\/[\p{L}\d ]{0,30}$/u);
    if (!m) return null;
    const from = m.from + m.text.indexOf('/');
    if (/Code|Math|URL|WikiLink/.test(syntaxTree(ctx.state).resolveInner(from, 1).name)) return null;
    const query = m.text.slice(m.text.indexOf('/') + 1).toLowerCase();
    if (/\s{2}$|^\s/.test(query)) return null;
    const words = query.split(/\s+/).filter(Boolean);
    const matches = (text: string) => words.every((w) => text.toLowerCase().split(/[\s,]+/).some((x) => x.startsWith(w)));
    const options: Completion[] = COMMANDS.filter((c) => matches(`${c.label} ${c.also ?? ''}`)).map((c) => ({
      label: c.label,
      detail: c.hint,
      apply(view: EditorView, _c: Completion, f: number, t: number) {
        insert(view, f, t, typeof c.text === 'function' ? c.text() : (c.text ?? ''), !!c.line, !!c.apart);
        c.run?.(view);
      },
    }));
    if (opts.templates) {
      const tree = await api<NotesTree>('/api/notes').catch(() => null);
      for (const n of tree?.notes ?? []) {
        if (n.folder.split('/')[0] !== TEMPLATES_FOLDER || !matches(`template ${n.title}`)) continue;
        options.push({
          label: `Template: ${n.title}`,
          detail: 'insert',
          apply: (view: EditorView, _c: Completion, f: number, t: number) => {
            view.dispatch({ changes: { from: f, to: t } });
            void api<ItemDetail>(`/api/items/${n.id}`).then((d) => {
              const text = fillTemplate(d.item.body.replace(/\n+$/, ''), opts.title());
              view.dispatch({ changes: { from: f, insert: text }, selection: { anchor: f + text.length }, userEvent: 'input.complete' });
            });
          },
        });
      }
    }
    return options.length ? { from, options, filter: false } : null;
  };
}
