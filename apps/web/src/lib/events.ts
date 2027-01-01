import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CanvasEventData } from '@cabinet/core/canvas';
import type { LibraryEvent } from '@cabinet/core/types';
import { forget } from './base.ts';

type Listener = (e: any) => void;
const listeners = new Set<Listener>();

export function onLibraryEvent(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** A library event about a canvas file. `origin: 'disk'` means another editor changed it. */
export type CanvasEvent = LibraryEvent & { kind: 'canvas'; data: CanvasEventData };

export function isCanvasEvent(e: unknown): e is CanvasEvent {
  return !!e && typeof e === 'object' && (e as LibraryEvent).kind === 'canvas' && !!(e as LibraryEvent).data;
}

/**
 * Listen for changes to canvases: one slug, or every canvas when `slug` is null. A rename
 * reaches listeners of both the old slug (`data.oldSlug`) and the new one. Returns an
 * unsubscribe function, so it can be returned from a `useEffect`.
 *
 * Item changes that affect an open canvas's `items` map (an item renamed, retitled or deleted)
 * arrive as ordinary item events through `onLibraryEvent`.
 */
export function onCanvasEvent(slug: string | null, fn: (e: CanvasEvent) => void) {
  return onLibraryEvent((e) => {
    if (!isCanvasEvent(e)) return;
    if (slug === null || e.data.slug === slug || e.data.oldSlug === slug) fn(e);
  });
}

/** One EventSource for the app. Refreshes queries when the library changes anywhere. */
export function useLibraryEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let pending: ReturnType<typeof setTimeout> | null = null;
    let canvasesOnly = true;
    const connect = () => {
      es = new EventSource('/api/events');
      es.addEventListener('library', (msg) => {
        const e = JSON.parse((msg as MessageEvent).data);
        if (e.kind === 'deleted' && e.id) forget(e.id);
        for (const l of listeners) l(e);
        if (e.kind === 'job' && e.data?.state === 'started') return;
        // A canvas save only changes the canvas lists (all canvases, and the ones an item is on),
        // so it should not refetch the whole app.
        if (!isCanvasEvent(e)) canvasesOnly = false;
        if (pending) clearTimeout(pending);
        pending = setTimeout(() => {
          const onlyCanvases = canvasesOnly;
          canvasesOnly = true;
          qc.invalidateQueries({
            predicate: (q) => {
              const k = q.queryKey[0];
              // the open item and the open canvas are refreshed by their own views, to respect unsaved edits
              if (k === 'item-edit' || k === 'canvas-edit') return false;
              return onlyCanvases ? k === 'canvases' || k === 'item-canvases' : true;
            },
          });
        }, 120);
      });
      es.onerror = () => {
        es?.close();
        retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      es?.close();
      if (retry) clearTimeout(retry);
      if (pending) clearTimeout(pending);
    };
  }, [qc]);
}
