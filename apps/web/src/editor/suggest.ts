// What you can link to: type `[[`, or `@` at the start of a word. Both write `[[slug]]`.

import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { addDays, isDay, weekday } from '@cabinet/core/days';
import { parseWhen } from '@cabinet/core/find';
import { DAY_KIND, kindOf, NOTE_KIND, shortTitle } from '@cabinet/core/kinds';
import { compareNames, folderOfPath, type NotesTree } from '@cabinet/core/notes';
import { api, type ItemSummary } from '../lib/api.ts';
import { today } from '../lib/base.ts';
import { dayLabel, headings } from '../lib/markdown.ts';
import { iconSvg, tileHtml } from '../lib/tiles.ts';
import { linkResolver } from './resolver.ts';

/** A row of a menu: what is in front of its name, as HTML. */
export interface MenuRow extends Completion {
  face?: string;
}

/** For `autocompletion`: draws `face`. */
export const faces = {
  position: 20,
  render(row: Completion) {
    const el = document.createElement('span');
    el.className = 'cm-face';
    el.innerHTML = (row as MenuRow).face ?? '';
    return el;
  },
};

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Days that fit what was typed: today, tomorrow, "fri" (the next one), "jan 12" (the nearest one), 2026-12-31. */
export function daysFor(query: string, now: string): Array<{ day: string; name: string }> {
  const q = query.trim().toLowerCase();
  const near = [
    { day: now, name: 'Today' },
    { day: addDays(now, 1), name: 'Tomorrow' },
  ];
  if (!q) return near;
  const found = [...near, { day: addDays(now, -1), name: 'Yesterday' }].filter((d) => d.name.toLowerCase().startsWith(q));
  if (q.length > 1) {
    for (let i = 1; i <= 7; i++) {
      const day = addDays(now, i);
      if (DAYS[weekday(day)].toLowerCase().startsWith(q)) found.push({ day, name: DAYS[weekday(day)] });
    }
  }
  const date = /^(\d{1,2})\.? ([a-z]{3,})$/.exec(q);
  const text = date ? `${date[2]} ${date[1]}` : q;
  if (isDay(q) || /^[a-z]{3,9}\.? \d{1,2}$/.test(text)) {
    // The last one there was, unless the next one is closer.
    const when = parseWhen(text.replace('.', ''), now)?.[0];
    const next = when && !isDay(q) ? `${Number(when.slice(0, 4)) + 1}${when.slice(4)}` : undefined;
    const day = when && next && isDay(next) && Date.parse(next) - Date.parse(now) < Date.parse(now) - Date.parse(when) ? next : when;
    if (day && !found.some((d) => d.day === day)) found.push({ day, name: dayLabel(day) });
  }
  return found;
}

/** Insert a link target and close the brackets, unless they are closed already. `whole` also opens them, in place of an `@`. */
function link(target: string, whole = false) {
  return (view: EditorView, _c: unknown, from: number, to: number) => {
    const closed = !whole && view.state.sliceDoc(to, to + 2) === ']]';
    const insert = (whole ? '[[' : '') + target + (closed ? '' : ']]');
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length + (closed ? 2 : 0) }, userEvent: 'input.complete' });
  };
}

/** The headings of the note named before the `#` in `[[note#`. */
async function headingsOf(ctx: CompletionContext, target: string, query: string): Promise<CompletionResult | null> {
  const { id } = await api<{ id: string | null }>(`/api/resolve?ref=${encodeURIComponent(target)}`);
  const note = id ? await linkResolver.note(id) : null;
  if (!note) return null;
  const q = query.toLowerCase();
  const found = headings(note.item.body).filter((h) => h.text.toLowerCase().includes(q));
  return { from: ctx.pos - query.length, filter: false, options: found.map((h) => ({ label: h.text, detail: `heading ${h.level}`, apply: link(h.text.replace(/[[\]|#]/g, ' ')) })) };
}

function itemRow(item: ItemSummary, whole: boolean): MenuRow {
  const kind = kindOf(item, linkResolver.kinds);
  const folder = item.type === 'note' && folderOfPath(item.path);
  return {
    label: shortTitle(item.title, kind) || 'Untitled',
    detail: kind.id === NOTE_KIND && folder ? folder : kind.name,
    face: tileHtml(kind.icon, kind.color),
    apply: link(item.slug, whole),
  };
}

/** In code, an equation, an address or a link, where these signs mean something else. */
export const inSource = (state: EditorState, pos: number) => /Code|Math|URL|Wiki|HTML|Comment/.test(syntaxTree(state).resolveInner(pos, 1).name);

/** `folders`: also offer folders, and to make a note that isn't there. */
export function linkSuggestions(opts: { exclude?: string; folders?: boolean } = {}) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(Math.max(0, ctx.pos - line.from - 120), ctx.pos - line.from);
    const open = /\[\[([^[\]|]*)$/.exec(before);
    // A word that starts with @. One in an address, such as someone@example.com, doesn't.
    const at = open ? null : /(?:^|[\s([{"'“‘*_>])@((?:[^\s@[\]|][^@[\]|]{0,48})?)$/.exec(before);
    const query = open?.[1] ?? at?.[1];
    if (query === undefined) return null;
    const from = ctx.pos - query.length - (at ? 1 : 0);
    if (at ? inSource(ctx.state, from) : /Code|Math/.test(syntaxTree(ctx.state).resolveInner(from, -1).name)) return null;
    const hash = open ? query.indexOf('#') : -1;
    if (hash > 0) return headingsOf(ctx, query.slice(0, hash), query.slice(hash + 1));

    const name = query.trim();
    const q = name.toLowerCase();
    const [{ items }, tree] = await Promise.all([
      api<{ items: ItemSummary[] }>(`/api/suggest?q=${encodeURIComponent(name)}&limit=${q ? 10 : 7}`),
      open && opts.folders && q ? api<NotesTree>('/api/notes').catch(() => null) : null,
    ]);
    const now = today();
    const day = linkResolver.kinds.find((k) => k.id === DAY_KIND);
    const days = daysFor(name, now).map((d): MenuRow & { day: string } => ({
      label: d.name,
      detail: d.name === dayLabel(d.day) ? 'Day' : dayLabel(d.day),
      face: tileHtml(day?.icon ?? 'calendar-check', day?.color ?? 'pink'),
      apply: link(d.day, !!at),
      day: d.day,
    }));
    // After an @ the sentence goes on: only names with every word of it, so Enter at the end of a line is a new line.
    const has = (title: string, word: string) => title.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(word));
    const fits = ({ title }: ItemSummary) => !at || !q.includes(' ') || q.split(/[^\p{L}\p{N}]+/u).every((w) => has(title, w));
    const found = items.filter((i) => i.id !== opts.exclude && !days.some((d) => d.day === i.slug) && fits(i)).map((i) => itemRow(i, !!at));
    const folders = (tree?.folders ?? [])
      .filter((f) => f.toLowerCase().includes(q.replace(/\/$/, '')))
      .sort(compareNames)
      .slice(0, 4)
      .map((f): MenuRow => ({ label: `${f}/`, detail: 'Folder', face: tileHtml('folder'), apply: link(`${f}/`) }));
    const rows: MenuRow[] = q.length > 2 ? [...days, ...found, ...folders] : [...found, ...days, ...folders];
    const missing = open ? !items.some((i) => i.title.toLowerCase() === q || i.slug === q) && !q.endsWith('/') : !rows.length && /^\S+(?: \S+){0,2}$/.test(query) && !items.some((i) => has(i.title, q.split(' ')[0]!));
    if (opts.folders && q && missing) rows.push({ label: `New note “${name}”`, detail: 'made when you open it', face: `<span class="ui-tile c-gray">${iconSvg('pen-line')}</span>`, apply: link(name, !!at) });
    return rows.length ? { from, filter: false, options: rows } : null;
  };
}
