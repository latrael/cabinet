import { useSyncExternalStore } from 'react';
import type { Ref } from '@cabinet/core/layout';

/** What the panel on the right can show. */
export type Tool = 'page' | 'graph' | 'links' | 'found' | 'calendar' | 'search';

export interface Beside {
  tool: Tool;
  /** For `page`: what is open there. Without one it asks. */
  ref?: Ref;
}

let state: Beside | null = null;
const subs = new Set<() => void>();
const set = (next: Beside | null) => {
  state = next;
  for (const fn of subs) fn();
};

export const getBeside = () => state;
export function useBeside(): Beside | null {
  return useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => subs.delete(fn);
  }, getBeside);
}

/** Items and days open as a page beside; anything else opens in the main sheet. */
export const canOpenBeside = (ref: Ref) => ref === 'today' || /^(item|day):/.test(ref);
export const openBeside = (ref: Ref) => set({ tool: 'page', ref });
export const openTool = (tool: Tool) => set({ tool });
/** The button of the tool that is open closes it. */
export const toggleTool = (tool: Tool) => set(state?.tool === tool ? null : { tool });
export const closeBeside = () => state && set(null);

/** The id of the item open beside. The same note can't be edited in two places, so the main sheet lets go of it. */
export const besideItem = (b: Beside | null): string | null => (b?.tool === 'page' && b.ref?.startsWith('item:') ? b.ref.slice('item:'.length) : null);
