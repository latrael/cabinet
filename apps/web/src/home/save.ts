// Home as it is on screen: what the server has, with the changes on top that are still being saved.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api.ts';
import { layoutQuery, learn, type LayoutView } from '../lib/base.ts';
import { toast } from '../lib/store.ts';
import type { Home, Op } from './ops.ts';

/** Changes close together (an arrow key held down) go in one save. */
const WAIT_MS = 250;

let waiting: Op[] = [];
let saving = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const keep = (next: Op[]) => {
  waiting = next;
  for (const fn of subs) fn();
};
const apply = (home: Home, ops: Op[]) => ops.reduce((h, op) => op(h), home);

async function save(qc: QueryClient, leaving = false) {
  clearTimeout(timer);
  if (saving || !waiting.length) return;
  saving = true;
  const ops = waiting;
  const key = layoutQuery.queryKey;
  try {
    for (let attempt = 0; ; attempt++) {
      // When Home changed somewhere else meanwhile, the same changes are done again on the newer one.
      const base = (attempt === 0 && qc.getQueryData<LayoutView>(key)) || (await api<LayoutView>('/api/layout'));
      try {
        const saved = await api<LayoutView>('/api/layout', { method: 'PUT', json: { home: apply(base.layout.home, ops), baseHash: base.hash }, keepalive: leaving });
        learn(Object.values(saved.items));
        // An older answer that is still on its way would show Home as it was.
        await qc.cancelQueries({ queryKey: key });
        qc.setQueryData(key, saved);
        break;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409) || attempt >= 5) throw e;
      }
    }
  } catch (e) {
    toast(`Couldn’t save how Home is arranged: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
    void qc.invalidateQueries({ queryKey: key });
  }
  saving = false;
  keep(waiting.filter((op) => !ops.includes(op)));
  if (waiting.length) void save(qc);
}

/** Home's columns, and the way to change them. A change shows at once and is saved a moment later. */
export function useHome() {
  const qc = useQueryClient();
  useQuery(layoutQuery);
  const ops = useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => waiting,
  );
  // Read from the cache and not from the query's own result, which comes a tick after `waiting` was emptied.
  const saved = qc.getQueryData<LayoutView>(layoutQuery.queryKey)?.layout.home;
  const home = useMemo(() => saved && apply(saved, ops), [saved, ops]);

  const change = useCallback(
    (op: Op) => {
      keep([...waiting, op]);
      clearTimeout(timer);
      timer = setTimeout(() => void save(qc), WAIT_MS);
    },
    [qc],
  );
  useEffect(() => {
    const leave = () => void save(qc, true);
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [qc]);
  return { home, change };
}
