import { useQuery } from '@tanstack/react-query';
import type { ItemSummary } from '@cabinet/core/types';
import { dayQuery, useSummaries, useToday } from '../lib/base.ts';
import { useHere } from '../lib/go.tsx';

/** The item the main sheet shows, if it shows one: for the tools beside it. A day is its note. */
export function useHereItem(): ItemSummary | undefined {
  const here = useHere() ?? '';
  const now = useToday();
  const id = here.startsWith('item:') ? here.slice('item:'.length) : '';
  const day = here === 'today' ? now : here.startsWith('day:') ? here.slice('day:'.length) : '';
  const { get } = useSummaries(id ? [id] : []);
  const note = useQuery({ ...dayQuery(day), enabled: !!day }).data?.note;
  return id ? get(id) : day ? (note ?? undefined) : undefined;
}
