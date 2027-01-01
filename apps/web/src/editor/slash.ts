// The `/` menu: everything a note can hold. And the colours, when you type `> [!`.

import { startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { AtSign, CalendarDays, Clapperboard, Code, Columns2, Columns3, FileText, Heading1, Heading2, Heading3, LayoutTemplate, List, ListOrdered, Minus, PaintBucket, Paperclip, Pi, Sigma, SquareCheck, SquareDashed, Table, TextQuote, type LucideIcon } from 'lucide-react';
import { COLORS, type Color } from '@cabinet/core/kinds';
import { TEMPLATES_FOLDER, type NotesTree } from '@cabinet/core/notes';
import { api, type ItemDetail } from '../lib/api.ts';
import { iconSvg } from '../lib/tiles.ts';
import { fillTemplate, isoDate } from '../notes/templates.ts';
import { inSource, type MenuRow } from './suggest.ts';
import { pickFiles } from './upload.ts';

interface Command {
  label: string;
  hint: string;
  icon: LucideIcon | Color;
  /** Other words that find it. */
  also?: string;
  /** Text to insert; `CURSOR` marks where the cursor goes, or both ends of what is selected. `line` items start on their own line. */
  text?: string | (() => string);
  line?: boolean;
  /** It is a quote itself, so it isn't offered in one. */
  quote?: boolean;
  /** After a blank line: other apps take `---` right under text for a heading. */
  apart?: boolean;
  /** Only when it is asked for by name. */
  named?: boolean;
  run?: (view: EditorView) => void;
}

const CURSOR = '‸';
const name = (color: Color) => color[0].toUpperCase() + color.slice(1);

const COMMANDS: Command[] = [
  { label: 'Heading 1', hint: '#', icon: Heading1, also: 'h1 title', text: '# ‸', line: true },
  { label: 'Heading 2', hint: '##', icon: Heading2, also: 'h2 section', text: '## ‸', line: true },
  { label: 'Heading 3', hint: '###', icon: Heading3, also: 'h3', text: '### ‸', line: true },
  { label: 'Bulleted list', hint: '-', icon: List, also: 'ul unordered', text: '- ‸', line: true },
  { label: 'Numbered list', hint: '1.', icon: ListOrdered, also: 'ol ordered', text: '1. ‸', line: true },
  { label: 'Task', hint: '- [ ]', icon: SquareCheck, also: 'todo checklist checkbox', text: '- [ ] ‸', line: true },
  { label: 'Link to an item', hint: '[[', icon: AtSign, also: 'note folder saved reference backlink mention', text: '[[‸', run: (v) => void startCompletion(v) },
  { label: 'Coloured block', hint: '> [!green]', icon: PaintBucket, also: 'colored callout note tip warning box definition', text: '> [!green‸] ', line: true, quote: true, run: (v) => void startCompletion(v) },
  ...COLORS.map((color): Command => ({ label: `${name(color)} block`, hint: `> [!${color}]`, icon: color, text: `> [!${color}] ‸`, line: true, quote: true, named: true })),
  { label: 'Two columns', hint: 'side by side', icon: Columns2, also: '2 half callout blocks', text: '> [!green|half] ‸Left‸\n> \n\n> [!gold|half] Right\n> ', line: true, quote: true },
  { label: 'Three columns', hint: 'side by side', icon: Columns3, also: '3 third callout blocks', text: '> [!green|third] ‸Left‸\n> \n\n> [!gold|third] Middle\n> \n\n> [!blue|third] Right\n> ', line: true, quote: true, named: true },
  { label: 'Today’s date', hint: '', icon: CalendarDays, also: 'now day', text: () => isoDate() },
  { label: 'Show a note here', hint: '![[', icon: FileText, also: 'embed transclude', text: '![[‸', run: (v) => void startCompletion(v) },
  { label: 'Picture, video, PDF or file', hint: 'upload', icon: Paperclip, also: 'image photo audio attachment media embed', text: '', run: (v) => pickFiles(v) },
  { label: 'YouTube or Vimeo video', hint: '![](…)', icon: Clapperboard, also: 'embed video player', text: '![](‸)', line: true },
  { label: 'Equation', hint: '$$', icon: Sigma, also: 'math latex formula', text: '$$\n‸\n$$\n', line: true },
  { label: 'Inline equation', hint: '$x$', icon: Pi, also: 'math latex formula', text: '$‸$' },
  { label: 'Table', hint: '| |', icon: Table, also: 'grid columns', text: '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| ‸ |  |  |\n|  |  |  |\n', line: true },
  { label: 'Quote', hint: '>', icon: TextQuote, also: 'blockquote', text: '> ‸', line: true },
  { label: 'Code block', hint: '```', icon: Code, also: 'snippet pre', text: '```\n‸\n```\n', line: true },
  { label: 'Divider', hint: '---', icon: Minus, also: 'rule line hr separator', text: '---\n\n‸', line: true, apart: true },
];

const swatch = (color: Color) => `<span class="cm-swatch c-${color}"></span>`;
const faceOf = (icon: Command['icon']) => (typeof icon === 'string' ? swatch(icon) : iconSvg(icon));

/** Replace `/query` with text and leave the cursor where the text marks it. In a quote the new lines are in it too. */
function insert(view: EditorView, from: number, to: number, text: string, ownLine: boolean, apart: boolean) {
  const { doc } = view.state;
  const line = doc.lineAt(from);
  const quote = /^(?: {0,3}> ?)*/.exec(line.text)![0];
  const under = line.number > 1 && !!doc.line(line.number - 1).text.slice(quote.length).trim();
  const first = !doc.sliceString(line.from + quote.length, from).trim();
  const lead = ownLine && !first ? (apart ? '\n\n' : '\n') : apart && under ? '\n' : '';
  const [before, inside = '', after = ''] = (lead + text).replace(/\n/g, `\n${quote}`).split(CURSOR);
  const selects = text.split(CURSOR).length > 2;
  const anchor = from + before.length;
  view.dispatch({
    changes: { from, to, insert: before + inside + after },
    selection: { anchor, head: selects ? anchor + inside.length : anchor },
    userEvent: 'input.complete',
  });
}

/** Type `/` at the start of a line or after a space for a menu of everything a note can hold. */
export function slashMenu(opts: { title: () => string; templates?: boolean }) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const m = ctx.matchBefore(/(?:^|[\s>])\/[\p{L}\d ]{0,30}$/u);
    if (!m) return null;
    const from = m.from + m.text.indexOf('/');
    if (inSource(ctx.state, from)) return null;
    const query = m.text.slice(m.text.indexOf('/') + 1).toLowerCase();
    if (/\s{2}$|^\s/.test(query)) return null;
    const words = query.split(/\s+/).filter(Boolean);
    const starts = (text: string) => words.every((w) => text.toLowerCase().split(/[\s,]+/).some((x) => x.startsWith(w)));
    const quoted = /^ {0,3}>/.test(ctx.state.doc.lineAt(from).text);
    const options: MenuRow[] = COMMANDS.filter((c) => !(quoted && c.quote) && !(c.named && !words.some((w) => w.length > 1 && c.label.toLowerCase().startsWith(w))) && starts(`${c.label} ${c.also ?? ''}`)).map((c) => ({
      label: c.label,
      detail: c.hint,
      face: faceOf(c.icon),
      apply(view: EditorView, _c: Completion, f: number, t: number) {
        insert(view, f, t, typeof c.text === 'function' ? c.text() : (c.text ?? ''), !!c.line, !!c.apart);
        c.run?.(view);
      },
    }));
    if (opts.templates) {
      const tree = await api<NotesTree>('/api/notes').catch(() => null);
      for (const n of tree?.notes ?? []) {
        if (n.folder.split('/')[0] !== TEMPLATES_FOLDER || !starts(`template ${n.title}`)) continue;
        options.push({
          label: n.title,
          detail: 'template',
          face: iconSvg(LayoutTemplate),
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

const WIDTHS: Array<[name: string, hint: string, icon: LucideIcon]> = [
  ['half', 'two side by side', Columns2],
  ['third', 'three side by side', Columns3],
  ['full', 'on its own', SquareDashed],
];

/** The colour of a block, and after a `|` its width, while the cursor is in `> [!green|half]`. */
export function blockMenu(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const m = /^ {0,3}> ?\[!([\w-]*)(?:\|([\w]*))?$/.exec(line.text.slice(0, ctx.pos - line.from));
  if (!m || inSource(ctx.state, line.from)) return null;
  const [, color, width] = m;
  const rest = /^([\w-]*)((?:\|[\w ]*)*)(\]?)([ \t]?)/.exec(line.text.slice(ctx.pos - line.from))!;
  /** Put the word in, and go on to the title. */
  const pick = (from: number, word: string, keep: string) => (view: EditorView) => {
    const text = `${word}${keep}] `;
    view.dispatch({ changes: { from, to: ctx.pos + rest[0].length, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.complete' });
  };
  if (width !== undefined) {
    const from = ctx.pos - width.length;
    const fit = WIDTHS.filter(([w]) => w.startsWith(width.toLowerCase()));
    return fit.length ? { from, filter: false, options: fit.map(([w, hint, icon]): MenuRow => ({ label: w, detail: hint, face: iconSvg(icon), apply: w === 'full' ? pick(from - 1, '', '') : pick(from, w, '') })) } : null;
  }
  const from = ctx.pos - color.length;
  const typed = color.toLowerCase();
  // Right after one was made, all of them.
  const fit = (COLORS as readonly string[]).includes(typed) ? COLORS : COLORS.filter((c) => c.startsWith(typed));
  return fit.length ? { from, filter: false, options: fit.map((c): MenuRow => ({ label: name(c), face: swatch(c), apply: pick(from, c, rest[2]) })) } : null;
}
