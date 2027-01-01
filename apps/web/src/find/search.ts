// One search: what is typed, what it finds and which line is chosen. The palette, the panel beside and the page
// all use this, and only look different.
import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { parseFind, type FindQuery } from '@cabinet/core/find';
import { api, canvasesQuery } from '../lib/api.ts';
import { closeQuery, findQuery, useKinds, useOfKind, useToday, type FindResult } from '../lib/base.ts';
import { useGo, type How } from '../lib/go.tsx';
import { tagColor } from '../ui/ui.tsx';
import { useDeeds } from './deeds.tsx';
import { answer, foundAny, type AnswerFrom, type Group, type Row } from './rows.ts';
import { suggest } from './suggest.ts';
import { complete, settle, typedText, type Typed } from './typed.ts';

export const tagsQuery = { queryKey: ['tags'] as const, queryFn: () => api<{ tags: Array<{ tag: string; count: number }> }>('/api/tags') };
const SUGGESTS: Record<string, string> = { tag: 'Tags', kind: 'Kinds', status: 'Status', made: 'Made', changed: 'Changed', has: 'That have', no: 'Without', is: 'That are' };

export interface SearchOptions {
  initial: () => Typed;
  /** Only items: to open beside, or to pick one. */
  only?: boolean;
  /** One is being picked for something else. */
  picks?: boolean;
  limit?: number;
  byKind?: boolean;
  /** What can be made from here, when that is something else than usual. */
  make?: AnswerFrom['make'];
  /** What to do with the line that is chosen. */
  onOpen: (row: Row, how?: How) => void;
  /** Called with every change. */
  onTyped?: (t: Typed) => void;
}

export interface Search {
  typed: Typed;
  setTyped: (t: Typed) => void;
  /** The same, from somewhere else than the field: `onTyped` isn't called. */
  reset: (t: Typed) => void;
  query: FindQuery;
  data: FindResult | undefined;
  error: Error | null;
  groups: Group[];
  found: boolean;
  rows: Row[];
  /** The line ↵ opens. */
  chosen: Row | undefined;
  choose: (row: Row) => void;
  move: (by: 1 | -1) => void;
  enter: (how?: How) => void;
  /** Finish the filter that is being typed. False when there is none. */
  finish: () => boolean;
  open: (row: Row, how?: How) => void;
}

/** A value once it has been the same for a moment. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function useSearch({ initial, only, picks, limit, byKind, make, onOpen, onTyped }: SearchOptions): Search {
  const kinds = useKinds();
  const now = useToday();
  const [typed, set] = useState(initial);
  const [key, setKey] = useState<string | null>(null);
  const waiting = useRef<{ how?: How } | null>(null);

  const text = typedText(typed);
  const res = useQuery(findQuery(text, { kind: typed.kind ?? undefined, limit }));
  const data = res.data;
  const fresh = !!data && !res.isPlaceholderData;

  // Close in meaning: asked for once the typing stops, and only when there isn't much else.
  const settled = useSettled(text, 300);
  const wantsMore = fresh && settled === text && data.query.words.length > 0 && data.hits.length < 8 && typed.kind !== 'canvas' && typed.kind !== 'task';
  const close = useQuery({ ...closeQuery(text, typed.kind ?? undefined), enabled: wantsMore });

  // What a half-typed filter could be.
  const query = parseFind(typed.text, kinds, now);
  const field = query.typing && kinds.flatMap((k) => k.fields).find((f) => f.id === query.typing!.key);
  const tags = useQuery({ ...tagsQuery, staleTime: 60_000, placeholderData: keepPreviousData }).data?.tags ?? [];
  const items = useOfKind(field?.kind ?? '', field?.type === 'items' && !!field.kind);
  const completions = suggest(query, { kinds, tags, items }).map(
    (s): Row => ({ key: `finish:${s.insert}`, title: s.label, face: s.tag ? { icon: s.icon, color: tagColor(s.tag) } : s, what: s.count ? String(s.count) : undefined, insert: s.insert, about: `The same as typing ${s.insert}`, score: 0 }),
  );

  const canvases = useQuery({ ...canvasesQuery, enabled: !only }).data ?? [];
  const usual = useDeeds();
  const all = data ? answer({ data, close: wantsMore ? close.data : undefined, canvases, kinds, now, places: usual.places, deeds: usual.deeds, make: make ?? usual.make, only, picks, byKind }) : [];
  const groups = completions.length ? [{ id: 'finish', head: SUGGESTS[query.typing!.key] ?? field?.label, rows: completions }, ...all] : all;
  const rows = groups.flatMap((g) => g.rows);
  const at = Math.max(0, rows.findIndex((r) => r.key === key));
  const chosen = rows[at] as Row | undefined;

  const reset = (t: Typed) => {
    set(t);
    setKey(null);
    waiting.current = null;
  };
  const setTyped = (t: Typed) => {
    const next = settle(t, kinds, now);
    reset(next);
    onTyped?.(next);
  };
  const open = (row: Row, how?: How) => {
    if (row.insert) setTyped(complete(typed, query, row.insert, kinds, now));
    else onOpen(row, how);
  };

  // ↵ before the answer was there: open what it finds, but don't make anything nobody has seen yet.
  const latest = useRef({ open, chosen });
  useEffect(() => {
    latest.current = { open, chosen };
  });
  useEffect(() => {
    const w = waiting.current;
    if (!fresh || !w) return;
    waiting.current = null;
    const row = latest.current.chosen;
    if (row && !row.makes) latest.current.open(row, w.how);
  }, [fresh, data]);

  return {
    typed,
    setTyped,
    reset,
    query,
    data,
    error: res.error,
    groups,
    found: foundAny(groups),
    rows,
    chosen,
    choose: (row) => setKey(row.key),
    move: (by) => rows.length && setKey(rows[(at + by + rows.length) % rows.length].key),
    enter: (how) => {
      if (chosen?.insert || fresh) {
        if (chosen) open(chosen, how);
      } else waiting.current = { how };
    },
    finish: () => {
      const row = chosen?.insert ? chosen : completions[0];
      if (row) open(row);
      return !!row;
    },
    open,
  };
}

/** Open a line the usual way: go where it goes, or do what it does. */
export function useOpenRow() {
  const go = useGo();
  return (row: Row, how?: How) => (row.run ? row.run(how) : row.ref && go(row.ref, how, { item: row.item }));
}
