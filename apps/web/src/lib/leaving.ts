// The page is being closed, or left for another site. One listener from the start, because on `window` they run in the
// order they were added: fields hand over what was typed first, then whoever saves sends it.
import { useEffect, useLayoutEffect, useRef } from 'react';

let leaving = false;
export const isLeaving = () => leaving;

const fields = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    leaving = true;
    for (const fn of fields) fn();
  });
  window.addEventListener('pageshow', () => (leaving = false));
}

/** Runs when this goes off the screen or the page is closed: the last moment to keep what was typed. */
export function useLeaving(fn: () => void) {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    const leave = () => latest.current();
    fields.add(leave);
    return () => {
      fields.delete(leave);
      leave();
    };
  }, []);
}
