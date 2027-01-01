// Which open notes have the folders next to them: the ones opened from the folders, and any you asked for.
// From the sidebar, Home, a search or a link a note opens by itself.
import { useSyncExternalStore } from 'react';

const KEY = 'cabinet.notes.withFolders';
const subs = new Set<() => void>();
let ids: ReadonlySet<string> | null = null;

function load(): ReadonlySet<string> {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
const all = () => (ids ??= load());

function change(next: Set<string>) {
  ids = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    /* fine until the page is loaded again */
  }
  for (const fn of subs) fn();
}

export function withFolders(id: string, on: boolean) {
  if (all().has(id) === on) return;
  const next = new Set(all());
  if (on) next.add(id);
  else next.delete(id);
  change(next);
}
/** A note whose tab is closed starts afresh the next time it opens. */
export function keepWithFolders(stillOpen: (id: string) => boolean) {
  const next = new Set([...all()].filter(stillOpen));
  if (next.size !== all().size) change(next);
}
export function useWithFolders(id: string | undefined): boolean {
  return useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => subs.delete(fn);
  }, () => !!id && all().has(id));
}
