// An answer as the lines on screen, best first. The server knows items, tasks and folders; canvases, kinds, days,
// places and things to do are matched here, against the same words, so they come and go together with the rest.
import type { CanvasSummary } from '@cabinet/core/canvas';
import { dayTitle } from '@cabinet/core/days';
import { parseWhen, plainWords, tellingWords, titleScore } from '@cabinet/core/find';
import { fieldList, groupField, NOTE_KIND, type FieldOption, type Kind } from '@cabinet/core/kinds';
import { folderName, parentFolder } from '@cabinet/core/notes';
import type { ItemSummary } from '@cabinet/core/types';
import type { LucideIcon } from 'lucide-react';
import type { SearchHit } from '../lib/api.ts';
import type { FindResult, TaskView } from '../lib/base.ts';
import { shortDate } from '../lib/dates.ts';
import { itemInfo, placeRef, refOf, type How, type RefInfo } from '../lib/go.tsx';
import { dueLabel } from '../tasks/TaskRow.tsx';
import { optionColor } from '../ui/ui.tsx';

export interface Row {
  key: string;
  title: string;
  face: Pick<RefInfo, 'icon' | 'color' | 'cover'>;
  /** Instead of the face, for things to do. */
  sign?: LucideIcon;
  /** One line of its text, around the words. */
  line?: string;
  /** What it is, at the end of the line: Idea, Folder. */
  what?: string;
  stage?: FieldOption;
  date?: string;
  /** Where it goes. */
  ref?: RefInfo['ref'];
  item?: ItemSummary;
  task?: TaskView;
  canvas?: CanvasSummary;
  /** Does something, instead of going somewhere. */
  run?: (how?: How) => void;
  /** It makes something that isn't there yet, so a hasty ↵ leaves it alone. */
  makes?: boolean;
  /** Finishes the filter that is being typed. */
  insert?: string;
  /** What else it is called. */
  names?: string[];
  /** A sentence for the preview. */
  about?: string;
  score: number;
}

export interface Group {
  id: string;
  head?: string;
  /** How many there are, when that is worth saying. */
  count?: number;
  rows: Row[];
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const GRAY = { icon: 'circle', color: 'gray' } as const;

export function itemRow(item: ItemSummary, kinds: Kind[], line?: string, score = 0): Row {
  const info = itemInfo(item, kinds);
  const group = groupField(info.kind);
  const stage = fieldList(item.fields?.[group?.id ?? 'stage'])[0];
  return {
    key: `item:${item.id}`,
    title: info.title,
    face: info,
    line,
    what: info.kind?.name,
    stage: stage ? { name: stage, color: optionColor(group, stage) } : undefined,
    date: shortDate(item.updated),
    ref: info.ref,
    item,
    score,
  };
}

const canvasRow = (c: CanvasSummary, score: number): Row => ({
  key: `canvas:${c.slug}`,
  title: c.name,
  face: { icon: 'frame', color: 'teal' },
  line: c.nodeCount === 1 ? '1 card' : `${c.nodeCount} cards`,
  what: 'Canvas',
  date: shortDate(c.updated),
  ref: `canvas:${c.slug}`,
  canvas: c,
  score,
});

const taskRow = (t: TaskView, now: string): Row => ({
  key: `task:${t.itemId}:${t.line}:${t.text}`,
  title: t.text,
  face: { icon: 'circle-check', color: 'red' },
  line: t.item.title,
  what: t.due && !t.done ? dueLabel(t.due, now) : t.done ? 'Done' : undefined,
  ref: refOf(t.item),
  item: t.item,
  task: t,
  score: 0,
});

/** The day that is meant: "yesterday", "dec 24", or the start of "yesterday". */
export function dayMeant(text: string, now: string): { day: string; sure: boolean } | null {
  const said = plainWords(text);
  const one = (s: string) => {
    const days = parseWhen(s, now);
    return days && days[0] === days[1] ? days[0] : null;
  };
  const day = one(said);
  if (day) return { day, sure: true };
  const begun = said.length > 2 ? ['yesterday', 'tomorrow', ...WEEKDAYS.map((d) => d.toLowerCase())].find((w) => w.startsWith(said)) : undefined;
  return begun ? { day: one(begun)!, sure: false } : null;
}

function dayRow(text: string, now: string): Row | null {
  const meant = dayMeant(text, now);
  if (!meant) return null;
  const { day, sure } = meant;
  const away = Math.round((Date.parse(day) - Date.parse(now)) / 86_400_000);
  return {
    key: `day:${day}`,
    title: dayTitle(day).replace(`, ${now.slice(0, 4)}`, ''),
    face: { icon: 'calendar-check', color: 'pink' },
    line: away === 0 ? 'Today' : away === -1 ? 'Yesterday' : away === 1 ? 'Tomorrow' : WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7],
    what: 'Day',
    ref: placeRef(`day:${day}`),
    about: 'What was made, changed and due that day, and its note.',
    score: sure ? 98 : 60,
  };
}

/** Everything that is called something like the words, with how well it answers. */
function called(rows: readonly Row[], words: string[], lift = 0): Row[] {
  return rows.flatMap((r) => {
    const score = Math.max(...[r.title, ...(r.names ?? [])].map((n) => titleScore(plainWords(n), words)));
    return score ? [{ ...r, score: score + lift }] : [];
  });
}

export interface AnswerFrom {
  data: FindResult;
  close?: SearchHit[];
  canvases: readonly CanvasSummary[];
  kinds: Kind[];
  /** Today. */
  now: string;
  /** Home, Tasks, Settings… */
  places: readonly Row[];
  deeds: readonly Row[];
  /** What can be made with what was typed. `first` goes before everything: a pasted link, "new idea …". */
  make: (text: string, kind?: string) => { first: Row[]; last: Row[] };
  /** Only items: to open beside, or to pick one. */
  only?: boolean;
  /** One is being picked: a new one named what was typed is likelier meant than one with only some of the words. */
  picks?: boolean;
  /** For the page: only what is in the library, in one group for each kind when there are no words to rank by. */
  byKind?: boolean;
}

/** The canvases this search asks for. They have a name and nothing else, so only words and `kind:canvas` say something about them. */
export function canvasesFor(data: FindResult, canvases: readonly CanvasSummary[], kind = data.kind): Row[] {
  const { filters, words: typed, without } = data.query;
  const asked = kind === 'canvas' || (!kind && filters.some((f) => f.key === 'kind' && f.value === 'canvas' && !f.not));
  if (filters.some((f) => f.key !== 'kind' || f.not) || without.length || (!asked && (kind || filters.length))) return [];
  const words = tellingWords(typed);
  if (!words.length) return asked || !data.query.input.trim() ? [...canvases].sort((a, b) => b.updated.localeCompare(a.updated)).map((c) => canvasRow(c, 0)) : [];
  return canvases.flatMap((c) => {
    const score = titleScore(plainWords(c.name), words);
    return score ? [canvasRow(c, score + 1)] : [];
  });
}

export function answer({ data, close = [], canvases, kinds, now, places, deeds, make, only, picks, byKind }: AnswerFrom): Group[] {
  const { query, kind } = data;
  const words = tellingWords(query.words);
  const narrowed = query.filters.length > 0 || query.without.length > 0;
  const text = query.text.trim();
  const groups: Group[] = [];
  const items = data.hits.map((h) => itemRow(h.item, kinds, h.snippet, h.score));

  // Nothing typed yet: what was open lately, and a few things to do.
  if (!query.input.trim() && !kind) {
    groups.push({ id: 'last', head: data.opened ? 'Opened last' : 'Changed last', rows: items.slice(0, data.opened ? Math.min(data.opened, 8) : 8) });
    if (!only) groups.push({ id: 'do', head: 'Things to do', rows: deeds.filter((d) => d.score > 0) });
    return groups.filter((g) => g.rows.length);
  }

  const made = make(text, kind);
  const makes: Group = { id: 'make', head: 'Make it', rows: narrowed || byKind ? [] : made.last };
  const makesFirst = picks && data.instead === 'some';
  if (words.length && !narrowed && !byKind) groups.push({ id: 'first', rows: made.first });

  let best = items;
  /** The note of the day that was typed. */
  let note: Row | undefined;
  if (!only) {
    best = [...best, ...canvasesFor(data, canvases)];
    if (words.length && !narrowed && !kind && !byKind) {
      const day = dayRow(text, now);
      if (day) {
        // Its note may be there already, found by its title.
        note = best.find((r) => r.ref && placeRef(r.ref) === day.ref);
        if (note) note.score = Math.max(note.score, day.score);
        else best.push(day);
      }
      best.push(
        ...called(kinds.map((k): Row => ({ key: `kind:${k.id}`, title: k.plural, face: k, what: 'Kind', names: [k.name], ref: `kind:${k.id}`, about: `All your ${k.plural.toLowerCase()} on one page.`, score: 0 })), words, 3),
        ...called(places, words, 3),
        ...called(deeds, words, -6),
        ...called((data.folders ?? []).map((f): Row => ({ key: `folder:${f}`, title: folderName(f), face: { icon: 'folder', color: 'gray' }, what: 'Folder', line: parentFolder(f) || undefined, ref: `folder:${f}`, about: 'Everything in this folder.', score: 0 })), words),
      );
    }
    if (words.length) best.sort((a, b) => b.score - a.score);
  }

  if (byKind && !words.length) {
    for (const k of kinds) {
      const rows = best.filter((r) => r.item && itemInfo(r.item, kinds).kind?.id === k.id);
      groups.push({ id: k.id, head: k.plural, count: data.counts?.[k.id] ?? rows.length, rows });
    }
    groups.push({ id: 'canvas', head: 'Canvases', rows: best.filter((r) => r.canvas) });
  } else {
    // Items for other words than the ones typed come after a day, a canvas or something to do that is exactly right.
    const near = data.instead ? best.filter((r) => r.item && r !== note) : [];
    groups.push({ id: 'best', rows: best.filter((r) => !near.includes(r)) });
    if (makesFirst) groups.push(makes);
    groups.push({ id: 'near', head: data.instead === 'like' ? 'Spelled almost like that' : 'With some of these words', rows: near });
  }

  const tasks = only ? [] : (data.tasks ?? []).map((t) => taskRow(t, now));
  groups.push({ id: 'tasks', head: kind === 'task' ? undefined : 'Tasks', count: byKind ? data.counts?.task : undefined, rows: tasks });
  const seen = new Set(items.map((r) => r.key));
  groups.push({ id: 'close', head: 'Close in meaning', rows: close.map((h) => itemRow(h.item, kinds, h.snippet)).filter((r) => !seen.has(r.key)) });
  if (!makesFirst) groups.push(makes);
  return groups.filter((g) => g.rows.length);
}

/** Whether anything was found, besides what could be made. */
export const foundAny = (groups: readonly Group[]) => groups.some((g) => !['make', 'first', 'finish'].includes(g.id));

/** Kinds you can write a new one of. Reading is saved from somewhere, and a day has its note by itself. */
export const canMake = (k: Kind) => k.id !== 'day' && (!!k.folder || k.id === NOTE_KIND || !k.types?.length);

/** "new idea garden sensors" → the idea kind and "garden sensors". */
export function makeMeant(text: string, kinds: Kind[]): { kind: string; title: string } | null {
  const m = /^(?:new|add|make|create)\s+(?:an?\s+)?(.+)$/i.exec(text.trim());
  if (!m) return null;
  for (const k of [...kinds.filter(canMake), { id: 'task', name: 'Task' }]) {
    const rest = m[1].slice(k.name.length);
    if (m[1].toLowerCase().startsWith(k.name.toLowerCase()) && /^:?\s+\S/.test(rest)) return { kind: k.id, title: rest.replace(/^:?\s+/, '') };
  }
  return null;
}
