// Home as it is laid out on screen right now, for dragging and for sliding blocks to their new place.
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { ColumnBox, Home, Place } from './ops.ts';

const columnsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(':scope > .hm-col')];
const slotsOf = (col: HTMLElement) => [...col.querySelectorAll<HTMLElement>(':scope > .hm-slot')];
export const slotOf = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`);

/** On a phone the columns are under each other (see home.css). */
export const isStacked = (root: HTMLElement) => getComputedStyle(root).flexDirection === 'column';
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function measure(root: HTMLElement): ColumnBox[] {
  const box = (el: HTMLElement) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom };
  };
  return columnsOf(root).map((c) => ({ ...box(c), blocks: slotsOf(c).map((s) => ({ id: s.dataset.slot!, ...box(s) })) }));
}

/** Where something new goes: the shortest column, or the end when they are under each other. */
export function roomiest(root: HTMLElement): Place {
  const stacked = isStacked(root);
  const ends = measure(root).map((c) => (stacked ? -c.top : (c.blocks.at(-1)?.bottom ?? c.top)));
  return { col: ends.indexOf(Math.min(...ends)), before: null };
}

/** Blocks slide from where they were to where they are now. Call what it returns right before something moves. */
export function useSliding(root: RefObject<HTMLElement | null>, home: Home | undefined): () => void {
  const was = useRef<Map<string, { x: number; y: number }> | null>(null);
  const places = useCallback(() => {
    const at = root.current!.getBoundingClientRect();
    return new Map(
      columnsOf(root.current!)
        .flatMap(slotsOf)
        .map((s) => {
          const r = s.getBoundingClientRect();
          return [s.dataset.slot!, { x: r.left - at.left, y: r.top - at.top }] as const;
        }),
    );
  }, [root]);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = null;
    if (!before || !root.current) return;
    for (const [id, now] of places()) {
      const from = before.get(id);
      if (!from || Math.hypot(from.x - now.x, from.y - now.y) < 1) continue;
      slotOf(root.current, id)!.animate([{ transform: `translate(${from.x - now.x}px, ${from.y - now.y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    }
  }, [home, places, root]);
  return useCallback(() => {
    if (root.current && !isCalm()) was.current = places();
  }, [places, root]);
}
