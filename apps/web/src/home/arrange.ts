// Whether Home is being arranged. Kept outside the page, so the search can start it from anywhere.
import { useEffect, useSyncExternalStore } from 'react';

let on = false;
/** Home pages on screen. Leaving Home ends arranging. */
let shown = 0;
const subs = new Set<() => void>();

function set(next: boolean) {
  if (on === next) return;
  on = next;
  for (const fn of subs) fn();
}

/** Start arranging Home, and go there first when something else is on screen. */
export function startArranging() {
  set(true);
  // The router follows the browser's own history, so this works outside React too.
  if (location.pathname !== '/') history.pushState({ __TSR_index: (history.state?.__TSR_index ?? 0) + 1 }, '', '/');
}
export const stopArranging = () => set(false);

/** For Home itself: is it being arranged? */
export function useArranging(): boolean {
  useEffect(() => {
    shown++;
    return () => {
      shown--;
      queueMicrotask(() => !shown && set(false));
    };
  }, []);
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => on,
  );
}
