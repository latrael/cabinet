import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Item, type ItemDetail } from './api.ts';
import { onLibraryEvent } from './events.ts';

export interface ConflictState {
  mine: { body?: string; frontmatter?: Record<string, unknown> };
  current: Item;
}

/**
 * Loads an item and provides `mutate(fn)`: apply a transformation to the latest body/frontmatter
 * and save it with the base hash. If the file changed in between, the transformation is
 * re-applied to the new version (safe for structural edits like project reorders).
 * `quiet`: open but out of sight (a background tab), so only its own changes refresh it.
 * `load`: gets it, when `id` is not an item's own id (a day, which may have no note yet).
 */
export function useItem(id: string, { quiet = false, load }: { quiet?: boolean; load?: () => Promise<ItemDetail> } = {}) {
  const qc = useQueryClient();
  const opened = useRef(false);
  const query = useQuery({
    queryKey: ['item-edit', id],
    queryFn: async () => {
      if (load) return load();
      const d = await api<ItemDetail>(`/api/items/${encodeURIComponent(id)}${opened.current ? '' : '?open=1'}`);
      opened.current = true;
      return d;
    },
  });
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  const dirty = useRef(false);

  const setDirty = useCallback((v: boolean) => {
    dirty.current = v;
  }, []);

  const hushed = useRef(quiet);
  useEffect(() => {
    // Links to it may have changed while it was out of sight.
    if (hushed.current && !quiet && !dirty.current) void qc.invalidateQueries({ queryKey: ['item-edit', id] });
    hushed.current = quiet;
  }, [id, qc, quiet]);

  // Refresh when the file changes elsewhere, unless the user has unsaved edits.
  useEffect(() => {
    return onLibraryEvent((e) => {
      const itemId = query.data?.item.id;
      if (!itemId) return;
      if (hushed.current && e.id !== itemId) return;
      if (e.kind === 'suggestions' || (e.kind === 'job' && e.id === itemId)) {
        void qc.invalidateQueries({ queryKey: ['item-edit', id] });
        return;
      }
      if (e.id !== itemId && !(e.kind === 'updated' || e.kind === 'created' || e.kind === 'deleted')) return;
      if (e.id === itemId && dirty.current && e.origin === 'disk') {
        setChangedOnDisk(true);
        return;
      }
      void qc.invalidateQueries({ queryKey: ['item-edit', id] });
    });
  }, [id, qc, query.data?.item.id]);

  const apply = useCallback(
    (detail: ItemDetail) => {
      // A refresh that is still on its way holds an older version than this one.
      void qc.cancelQueries({ queryKey: ['item-edit', id] });
      qc.setQueryData(['item-edit', id], detail);
      if (detail.item.id !== id) qc.setQueryData(['item-edit', detail.item.id], detail);
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'item-edit' });
    },
    [id, qc],
  );

  type Patch = { body?: string; frontmatter?: Record<string, unknown>; renameFile?: boolean };

  /** Save a patch computed from the current item. */
  const mutate = useCallback(
    async (fn: (item: Item) => Patch | null, opts: { rebase?: boolean; onConflictKeepMine?: boolean } = {}): Promise<ItemDetail | null> => {
      const d = qc.getQueryData<ItemDetail>(['item-edit', id]);
      if (!d) return null;
      let current = d.item;
      let patch = fn(current);
      if (!patch) return null;
      setSaving(true);
      try {
        for (let tries = 1; ; tries++) {
          try {
            const res = await api<ItemDetail>(`/api/items/${current.id}`, { method: 'PUT', json: { ...patch, baseHash: current.hash } });
            apply(res);
            setChangedOnDisk(false);
            dirty.current = false;
            return res;
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 409)) throw e;
            current = e.data.current as Item;
            // The same edit again, on top of the new version.
            const again = opts.rebase !== false && tries < 3 ? fn(current) : null;
            if (!again) {
              setConflict({ mine: patch, current });
              return null;
            }
            patch = again;
          }
        }
      } finally {
        setSaving(false);
      }
    },
    [apply, id, qc],
  );

  /** The dialog stays up until this is done, so nothing can be typed into a version that is about to be replaced. */
  const resolveConflict = useCallback(
    async (choice: 'mine' | 'disk' | 'copy') => {
      if (!conflict) return;
      const { mine, current } = conflict;
      try {
        if (choice === 'mine') {
          apply(await api<ItemDetail>(`/api/items/${current.id}`, { method: 'PUT', json: { ...mine, baseHash: current.hash } }));
        } else {
          if (choice === 'copy') await api<ItemDetail>(`/api/items/${current.id}/copy`, { method: 'POST', json: mine });
          await qc.cancelQueries({ queryKey: ['item-edit', id] });
          qc.setQueryData<ItemDetail>(['item-edit', id], (d) => d && { ...d, item: current });
          void qc.invalidateQueries(choice === 'copy' ? undefined : { queryKey: ['item-edit', id] });
        }
        dirty.current = false;
        setChangedOnDisk(false);
      } finally {
        setConflict(null);
      }
    },
    [apply, conflict, id, qc],
  );

  /** Ask which version to keep, for an edit that can't be applied to what is there now. */
  const raiseConflict = useCallback((mine: ConflictState['mine'], current: Item) => setConflict({ mine, current }), []);

  return { query, data: query.data, mutate, saving, conflict, resolveConflict, raiseConflict, changedOnDisk, setDirty, apply };
}
