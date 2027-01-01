// The home base on the client: kinds, Home and the pins, tasks, days, finds and the search box.
import { useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { dayOf } from '@cabinet/core/days';
import { DEFAULT_KINDS, type Kind } from '@cabinet/core/kinds';
import type { Layout, Ref } from '@cabinet/core/layout';
import type { FindQuery } from '@cabinet/core/find';
import { appendTask, changeTask as changeTaskIn, type TaskChange } from '@cabinet/core/tasks';
import type { Task } from '@cabinet/core/types';
import { api, ApiError, type ItemDetail, type ItemSummary, type SearchHit } from './api.ts';
import { editOpenText } from './open-text.ts';
import { toast } from './store.ts';

/** The browser's time zone. The server needs it to know what day it is here. */
export const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  return s.toString();
};

// ------------------------------------------------------------ what day it is

const dayListeners = new Set<() => void>();
let day = dayOf(new Date(), TZ);
const checkDay = () => {
  const now = dayOf(new Date(), TZ);
  if (now === day) return;
  day = now;
  for (const fn of dayListeners) fn();
};
if (typeof window !== 'undefined') {
  setInterval(checkDay, 30_000);
  window.addEventListener('focus', checkDay);
}
export const today = () => day;
/** Today as `2026-12-31`. Turns over at midnight while the page is open. */
export function useToday(): string {
  return useSyncExternalStore((fn) => {
    dayListeners.add(fn);
    return () => dayListeners.delete(fn);
  }, today);
}

// ------------------------------------------------------------ items by id

const known = new Map<string, ItemSummary>();
/** Remember what items are called and what they look like, so links and tabs to them show right away. */
export function learn(items: ReadonlyArray<ItemSummary | undefined | null>) {
  for (const i of items) if (i) known.set(i.id, i);
}
export const knownItem = (id: string): ItemSummary | undefined => known.get(id);
/** It was deleted. */
export const forget = (id: string) => void known.delete(id);

/** Items by id, for lists that only have ids (tabs, pins). What was deleted is missing from the answer. */
export function useSummaries(ids: string[]): { get: (id: string) => ItemSummary | undefined; ready: boolean } {
  const list = [...new Set(ids)].sort();
  const res = useQuery({
    queryKey: ['summaries', list.join(',')],
    queryFn: async () => {
      const { items } = await api<{ items: ItemSummary[] }>(`/api/summaries?ids=${list.map(encodeURIComponent).join(',')}`);
      learn(items);
      return new Map(items.map((i) => [i.id, i]));
    },
    enabled: list.length > 0,
    placeholderData: (p) => p,
  });
  return { get: (id) => res.data?.get(id) ?? known.get(id), ready: res.isSuccess && !res.isPlaceholderData };
}

// ------------------------------------------------------------ kinds

export interface KindsView {
  kinds: Kind[];
  hash: string;
  counts: Record<string, number>;
  /** How many items look like they are of a kind but don't say so. */
  suggested: Record<string, number>;
}

export const kindsQuery = { queryKey: ['kinds'] as const, queryFn: () => api<KindsView>('/api/kinds'), staleTime: 30_000 };

export function useKinds(): Kind[] {
  return useQuery({ ...kindsQuery, select: (d) => d.kinds }).data ?? DEFAULT_KINDS;
}
/** Until then the kinds are Cabinet's own, and one of yours seems not to exist. */
export const useKindsReady = (): boolean => useQuery(kindsQuery).isSuccess;
export function useKindsView(): KindsView {
  return useQuery(kindsQuery).data ?? { kinds: DEFAULT_KINDS, hash: '', counts: {}, suggested: {} };
}
/** Save all the kinds (add, change, reorder, remove). Throws `ApiError` 409 when they changed somewhere else meanwhile. */
export const saveKinds = (kinds: Array<Partial<Kind>>, baseHash?: string) => api<{ kinds: Kind[]; hash: string }>('/api/kinds', { method: 'PUT', json: { kinds, baseHash } });

export const suggestedQuery = (kind: string) => ({
  queryKey: ['kinds', 'suggested', kind] as const,
  queryFn: async () => (await api<{ items: ItemSummary[] }>(`/api/kinds/${encodeURIComponent(kind)}/suggested`)).items,
});
/** Make items of a kind. `null` gives them back the kind for their type. */
export const assignKind = (ids: string[], kind: string | null) => api('/api/kinds/assign', { method: 'POST', json: { ids, kind } });
/** Don't suggest a kind for these again. */
export const refuseKind = (ids: string[]) => api('/api/kinds/assign', { method: 'POST', json: { ids, refuse: true } });

/** Everything of a kind, last changed first. Filter and sort in the browser: it is the whole list. */
export const ofKindQuery = (kind: string) => ({
  queryKey: ['items', 'kind', kind] as const,
  queryFn: async () => {
    const { items } = await api<{ items: ItemSummary[] }>(`/api/items?${q({ kind, status: 'inbox,library', sort: 'updated', limit: 20_000 })}`);
    learn(items);
    return items;
  },
  staleTime: 10_000,
});
export const useOfKind = (kind: string, enabled = true) => useQuery({ ...ofKindQuery(kind), enabled }).data;

/** Make a new one of a kind: a note in the kind's folder, at the first stage. Use `make` in lib/go.tsx to also open it. */
export const createOfKind = (kind: string, more: { title?: string; body?: string; tags?: string[]; folder?: string; fields?: Record<string, unknown> } = {}) =>
  api<ItemDetail>('/api/notes', { method: 'POST', json: { kind, ...more } });

/** Set frontmatter on an item that isn't open on screen. `null` removes a key. For an open one use `useItem().mutate`. */
export const setFrontmatter = (id: string, frontmatter: Record<string, unknown>) => api<ItemDetail>(`/api/items/${encodeURIComponent(id)}`, { method: 'PUT', json: { frontmatter } });

// ------------------------------------------------------------ Home and the pins

export interface LayoutView {
  layout: Layout;
  hash: string;
  /** The items the layout points at, by ref (`item:<id>`). One that was deleted is missing. */
  items: Record<string, ItemSummary>;
}

export const layoutQuery = {
  queryKey: ['layout'] as const,
  queryFn: async () => {
    const v = await api<LayoutView>('/api/layout');
    learn(Object.values(v.items));
    return v;
  },
  staleTime: 30_000,
};

type PinChange = (pins: Ref[]) => Ref[];
/** What isn't saved yet, and the save that is going on. They go one after another. */
let waiting: PinChange[] = [];
let saving: Promise<void> = Promise.resolve();
const withWaiting = (v: LayoutView): LayoutView => ({ ...v, layout: { ...v.layout, pins: waiting.reduce((pins, fn) => fn(pins), v.layout.pins) } });

/**
 * Change what is pinned. It shows at once. The change is made again on what the server has, so pins that came from
 * somewhere else meanwhile stay, and so do those this page hasn't heard of yet. Doing it twice has to be the same as once.
 */
export function changePins(qc: QueryClient, change: PinChange): Promise<void> {
  const key = layoutQuery.queryKey;
  waiting = [...waiting, change];
  qc.setQueryData<LayoutView>(key, (v) => v && withWaiting(v));
  const save = async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        const base = (attempt === 0 && qc.getQueryData<LayoutView>(key)) || (await api<LayoutView>('/api/layout'));
        try {
          const saved = await api<LayoutView>('/api/layout', { method: 'PUT', json: { pins: change(base.layout.pins), baseHash: base.hash } });
          learn(Object.values(saved.items));
          waiting = waiting.filter((fn) => fn !== change);
          await qc.cancelQueries({ queryKey: key });
          qc.setQueryData(key, withWaiting(saved));
          return;
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 409) || attempt >= 5) throw e;
        }
      }
    } catch (e) {
      waiting = waiting.filter((fn) => fn !== change);
      toast(`Couldn’t save that: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
      void qc.invalidateQueries({ queryKey: key });
    }
  };
  return (saving = saving.then(save));
}

/** Pinned in the sidebar or not, and the way to change it. */
export function usePins() {
  const qc = useQueryClient();
  const pins = useQuery(layoutQuery).data?.layout.pins ?? NO_PINS;
  return {
    pins,
    isPinned: (ref: Ref) => pins.includes(ref),
    toggle: (ref: Ref) => changePins(qc, pins.includes(ref) ? (all) => all.filter((p) => p !== ref) : (all) => (all.includes(ref) ? all : [...all, ref])),
    /** Put a ref right before another one, or at the end. */
    place: (ref: Ref, before?: Ref) => {
      if (ref === before) return;
      void changePins(qc, (all) => {
        const rest = all.filter((p) => p !== ref);
        const at = before ? rest.indexOf(before) : -1;
        rest.splice(at < 0 ? rest.length : at, 0, ref);
        return rest;
      });
    },
  };
}
const NO_PINS: Ref[] = [];

// ------------------------------------------------------------ tasks

/** A task with the item it is written in. `itemId`, `line` and `text` say which one it is. */
export type TaskView = Task & { item: ItemSummary };

export const tasksQuery = { queryKey: ['tasks'] as const, queryFn: async () => (await api<{ tasks: TaskView[] }>('/api/tasks')).tasks };
/** What to do next, best first. */
export const deckQuery = (limit = 6) => ({ queryKey: ['tasks', 'deck', limit] as const, queryFn: async () => (await api<{ tasks: TaskView[] }>(`/api/tasks/deck?${q({ limit, tz: TZ })}`)).tasks });

/** Without `itemId` or `day` it goes in today's note. In a note that is open it goes into the text on screen. */
export const addTask = async (task: { text: string; due?: string; itemId?: string; day?: string }): Promise<unknown> =>
  editOpenText(task.itemId ?? `day:${task.day ?? today()}`, (body) => appendTask(body, task.text, task.due)) ?? api(`/api/tasks?${q({ tz: TZ })}`, { method: 'POST', json: task });

/**
 * Tick off, reword (`text`) or date (`due`, null to clear) a task. Lists on screen show it at once.
 * Ticked tasks stay in the list, struck through, until it is fetched again.
 */
export async function changeTask(qc: QueryClient, t: Pick<Task, 'itemId' | 'line' | 'text'>, change: TaskChange) {
  const same = (x: Task) => x.itemId === t.itemId && x.line === t.line && x.text === t.text;
  const patch = (l: TaskView[] | undefined) => l?.map((x) => (same(x) ? { ...x, done: change.done ?? x.done, text: change.text ?? x.text, due: change.due === undefined ? x.due : (change.due ?? undefined) } : x));
  qc.setQueriesData<TaskView[]>({ queryKey: ['tasks'] }, patch);
  const open = editOpenText(t.itemId, (body) => changeTaskIn(body, t, change));
  if (open) return open;
  try {
    await api('/api/tasks', { method: 'PUT', json: { itemId: t.itemId, line: t.line, text: t.text, done: change.done, newText: change.text, due: change.due } });
  } catch (e) {
    toast(`Couldn’t change that task: ${(e as Error).message}`, { tone: 'error' });
    void qc.invalidateQueries({ queryKey: ['tasks'] });
  }
}

// ------------------------------------------------------------ days

export interface DayView {
  day: string;
  note: ItemSummary | null;
  made: ItemSummary[];
  changed: ItemSummary[];
  /** Tasks due that day. */
  due: TaskView[];
}

/** One day. `tasks` are the ones written in its note. `note` is null until something was written. */
export const dayQuery = (d: string) => ({ queryKey: ['days', d] as const, queryFn: () => api<DayView & { tasks: TaskView[] }>(`/api/days/${d}?${q({ tz: TZ })}`) });
/** The days from `from` to `to` that have something on them. */
export const daysQuery = (from: string, to: string) => ({
  queryKey: ['days', from, to] as const,
  queryFn: async () => (await api<{ days: DayView[] }>(`/api/days?${q({ from, to, tz: TZ })}`)).days,
  placeholderData: (p: DayView[] | undefined) => p,
});
/** The day's note, made now if it isn't there yet. */
export const ensureDay = (d: string, body = '') => api<ItemDetail>(`/api/days/${d}`, { method: 'POST', json: { body } });

// ------------------------------------------------------------ finds

/** Something found for you: two things to link (`link`), something to pick up again (`next`) or an idea. */
export interface FindView {
  id: string;
  type: 'link' | 'next' | 'idea';
  text: string;
  items: ItemSummary[];
  /** `cabinet`, or `agent:<name>`. */
  by: string;
  created: string;
  status: 'new' | 'kept' | 'dismissed';
}

export const findsQuery = { queryKey: ['finds'] as const, queryFn: async () => (await api<{ finds: FindView[] }>(`/api/finds?${q({ tz: TZ })}`)).finds };

/** Keep (a `link` links its two items) or dismiss. It leaves the lists right away. */
export async function answerFind(qc: QueryClient, f: FindView, status: 'kept' | 'dismissed' | 'new') {
  if (status !== 'new') qc.setQueryData<FindView[]>(findsQuery.queryKey, (l) => l?.filter((x) => x.id !== f.id));
  try {
    await api(`/api/finds/${f.id}`, { method: 'POST', json: { status } });
  } catch (e) {
    toast((e as Error).message, { tone: 'error' });
  }
  void qc.invalidateQueries({ queryKey: findsQuery.queryKey });
}

// ------------------------------------------------------------ the search box

export interface FindResult {
  /** How what was typed was read: words, tags, kinds, fields, dates. */
  query: FindQuery;
  hits: SearchHit[];
  /** The kind that was asked for. */
  kind?: string;
  /** How many there are of each kind, and of tasks (`task`), also when only one kind was asked for. */
  counts: Record<string, number>;
  tasks: TaskView[];
  folders: string[];
  /** The words to mark. */
  marks: string[];
  /** Nothing had what was typed: these are for a word one letter off, or for only some of the words. */
  instead?: 'like' | 'some';
  /** With nothing typed: this many were opened last, the rest changed last. */
  opened?: number;
}
/** Words and filters (`#tag kind:idea status:parked made:dec-23`). With nothing typed: what was opened last. */
export const findQuery = (text: string, opts: { kind?: string; limit?: number } = {}) => ({
  queryKey: ['find', text, opts.kind ?? '', opts.limit ?? 30] as const,
  queryFn: async (): Promise<FindResult> => {
    const r = await api<FindResult>(`/api/find?${q({ q: text, kind: opts.kind, limit: opts.limit, tz: TZ })}`);
    learn(r.hits.map((h) => h.item));
    return { ...r, kind: opts.kind };
  },
  placeholderData: (p: FindResult | undefined) => p,
});
/** What is close in meaning and doesn't have the words. A model has to read the question, so it comes after the rest. */
export const closeQuery = (text: string, kind?: string) => ({
  queryKey: ['find', 'close', text, kind ?? ''] as const,
  queryFn: async () => (await api<{ hits: SearchHit[] }>(`/api/find/close?${q({ q: text, kind, tz: TZ })}`)).hits,
  staleTime: 60_000,
});
