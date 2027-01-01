import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dayTitle } from '@cabinet/core/days';
import { DAY_KIND } from '@cabinet/core/kinds';
import { api, ApiError, type ItemDetail } from '../lib/api.ts';
import { ensureDay, TZ, type DayView } from '../lib/base.ts';
import { useItem } from '../lib/useItem.ts';
import { sameText } from '../notes/drafts.ts';

/** What the open note of a day, and the drafts of it, go by. A day has one before it has a note. */
const keyOf = (day: string) => `day:${day}`;

/** A day without a note. Only the made ones have a hash. */
function blank(day: string): ItemDetail {
  const item = { id: keyOf(day), path: '', slug: day, type: 'note' as const, title: dayTitle(day), status: 'library' as const, created: '', updated: '', tags: [], collections: [], body: '', hash: '' };
  return { item: { ...item, frontmatter: { kind: DAY_KIND } as ItemDetail['item']['frontmatter'] }, backlinks: [], outgoing: [], suggestions: [] };
}

async function load(day: string): Promise<ItemDetail> {
  const { note } = await api<DayView>(`/api/days/${day}?tz=${encodeURIComponent(TZ)}`);
  return note ? api<ItemDetail>(`/api/items/${encodeURIComponent(note.id)}`) : blank(day);
}

/**
 * The day's note as `useNoteText` works with it, whether it is there yet or not: the first save makes it.
 * The server makes one note a day at most and answers with the one there is, so when another tab or the phone
 * was first, what was typed here goes into that one.
 */
export function useDayItem(day: string) {
  const qc = useQueryClient();
  const key = keyOf(day);
  const it = useItem(key, { load: () => load(day) });
  const { mutate: change, apply } = it;

  const mutate = useCallback<typeof change>(
    async (fn, opts) => {
      if (qc.getQueryData<ItemDetail>(['item-edit', key])?.item.hash) {
        try {
          return await change(fn, opts);
        } catch (e) {
          // Deleted somewhere else meanwhile: what is typed here starts a new one.
          if (!(e instanceof ApiError && e.status === 404)) throw e;
        }
      }
      const patch = fn(blank(day).item);
      if (!patch) return null;
      const made = await ensureDay(day, patch.body);
      apply(made);
      return sameText(made.item.body, patch.body ?? '') ? made : change(fn, opts);
    },
    [apply, change, day, key, qc],
  );

  const { data } = it;
  // One name for it from beginning to end, so a draft started before the note was made is found again after.
  return { ...it, mutate, data: data && { ...data, item: { ...data.item, id: key } }, noteId: data?.item.hash ? data.item.id : undefined };
}
