// Optimistic autosave for the open canvas, with the same hash / baseHash model the project
// Board uses (`useBoardEdits`): every edit updates the store at once; edits are batched and
// the whole document is written after 400 ms of quiet with the hash of the version it was
// based on. A stale hash gets a 409 and the conflict dialog.
//
// Unsaved edits are mirrored to localStorage, so a reload in the middle of a save does not
// lose them: on the next open they are saved (or offered in the conflict dialog when the
// file changed meanwhile).

import { useCallback, useEffect, useRef, useState } from 'react';
import { serializeCanvas, type CanvasDetail, type CanvasDocument } from '@cabinet/core/canvas';
import { createCanvas, getCanvas, isCanvasConflict, saveCanvas, ApiError, type CanvasSaveResult } from '../lib/api.ts';
import type { CanvasStore } from './store.ts';

export const AUTOSAVE_DELAY = 400;
const PENDING_PREFIX = 'cabinet.canvas.unsaved.';

export type SaveStatus = 'saved' | 'saving' | 'error' | 'conflict';

interface Pending {
  doc: CanvasDocument;
  baseHash: string;
  at: number;
}

export function readPending(slug: string): Pending | null {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_PREFIX + slug) ?? 'null');
    return v && typeof v.baseHash === 'string' && v.doc && Array.isArray(v.doc.nodes) && Array.isArray(v.doc.edges) ? v : null;
  } catch {
    return null;
  }
}

function writePending(slug: string, p: Pending) {
  try {
    localStorage.setItem(PENDING_PREFIX + slug, JSON.stringify(p));
  } catch {
    /* storage full or blocked: the edit is still saved normally */
  }
}

export function clearPending(slug: string) {
  try {
    localStorage.removeItem(PENDING_PREFIX + slug);
  } catch {
    /* ignore */
  }
}

/** Same content, ignoring the server-owned name and link-notes setting. */
export function sameContent(a: CanvasDocument, b: CanvasDocument): boolean {
  const strip = (d: CanvasDocument) => {
    const { cabinetName: _, cabinetLinkNotes: __, ...rest } = d;
    return serializeCanvas(rest as CanvasDocument);
  };
  return strip(a) === strip(b);
}

export interface AutosaveOptions {
  slug: string;
  name: string;
  store: CanvasStore;
  initial: CanvasDetail;
  /** After a successful save (fresh `items` for new file nodes). */
  onSaved?: (res: CanvasSaveResult) => void;
  /** After the document was replaced from disk (external change, "use theirs"). */
  onReplaced?: (detail: CanvasDetail) => void;
  /** After "Save mine as a copy" created a new canvas. */
  onCopied?: (detail: CanvasDetail) => void;
}

export function useCanvasAutosave({ slug, name, store, initial, onSaved, onReplaced, onCopied }: AutosaveOptions) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<CanvasDetail | null>(null);
  const baseHash = useRef(initial.hash);
  /** The document as of `baseHash` (what the file held when we last loaded or saved it). */
  const baseDoc = useRef(initial.doc);
  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const blocked = useRef(false); // a conflict is open: hold saves until it is resolved
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const recheck = useRef(false);
  const callbacks = useRef({ onSaved, onReplaced, onCopied });
  callbacks.current = { onSaved, onReplaced, onCopied };

  const openConflict = useCallback((current: CanvasDetail) => {
    blocked.current = true;
    clearTimeout(timer.current);
    setConflict(current);
    setStatus('conflict');
  }, []);

  const replace = useCallback(
    (detail: CanvasDetail) => {
      store.load(detail.doc);
      baseHash.current = detail.hash;
      baseDoc.current = detail.doc;
      dirty.current = false;
      clearPending(slug);
      setStatus('saved');
      setError(null);
      callbacks.current.onReplaced?.(detail);
    },
    [slug, store],
  );

  // Declared before `flush` so they can call each other through refs.
  const checkRef = useRef<() => Promise<void>>(async () => {});

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (inFlight.current) return inFlight.current;
    if (!dirty.current || blocked.current) return Promise.resolve();
    const doc = store.doc;
    setStatus('saving');
    let ok = false;
    const run = (async () => {
      try {
        const res = await saveCanvas(slug, doc, baseHash.current);
        baseHash.current = res.hash;
        baseDoc.current = res.doc;
        callbacks.current.onSaved?.(res);
        ok = true;
        if (store.doc === doc) {
          dirty.current = false;
          clearPending(slug);
          setStatus('saved');
          setError(null);
        } else {
          writePending(slug, { doc: store.doc, baseHash: res.hash, at: Date.now() });
        }
      } catch (e) {
        if (isCanvasConflict(e)) openConflict(e.data.current);
        else {
          setStatus('error');
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run.then(() => {
      // A canvas event that arrived meanwhile (often this save's own) is checked now.
      if (recheck.current) void checkRef.current();
      if (ok && dirty.current && !blocked.current && !timer.current) {
        // edits made while the request was in flight
        timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY);
      }
    });
  }, [openConflict, slug, store]);

  /** The file changed elsewhere: reload it when clean, or open the conflict dialog when there are unsaved edits. */
  const check = useCallback(async () => {
    if (inFlight.current) {
      recheck.current = true;
      return;
    }
    recheck.current = false;
    const base = baseHash.current;
    let fresh: CanvasDetail;
    try {
      fresh = await getCanvas(slug);
    } catch {
      return; // deleted or unreadable: the page handles deletion through its own event
    }
    // A save that started (or finished) meanwhile makes this copy stale; that save sees any real conflict.
    if (fresh.hash === baseHash.current || baseHash.current !== base || inFlight.current) return;
    if (dirty.current) openConflict(fresh);
    else replace(fresh);
  }, [openConflict, replace, slug]);
  checkRef.current = check;

  // Edits from the store: mirror locally, then save after a quiet period.
  useEffect(
    () =>
      store.onEdit((doc) => {
        dirty.current = true;
        writePending(slug, { doc, baseHash: baseHash.current, at: Date.now() });
        if (blocked.current) return;
        setStatus('saving');
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY);
      }),
    [flush, slug, store],
  );

  // Recover edits left by a reload or a crash mid-save. Once: a second run would swap the
  // document under a save in flight.
  const recovered = useRef(false);
  useEffect(() => {
    if (recovered.current) return;
    recovered.current = true;
    const pending = readPending(slug);
    if (!pending) return;
    if (sameContent(pending.doc, initial.doc)) {
      clearPending(slug);
      return;
    }
    store.load(pending.doc);
    dirty.current = true;
    if (pending.baseHash === initial.hash) void flush();
    else openConflict(initial);
    // only on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving the page: send what is pending (best effort; localStorage keeps it otherwise).
  useEffect(() => {
    const pagehide = () => {
      if (!dirty.current || blocked.current || inFlight.current) return;
      const body = JSON.stringify({ doc: store.doc, baseHash: baseHash.current });
      if (body.length > 60_000) return; // keepalive bodies are limited to 64 KB
      void fetch(`/api/canvases/${encodeURIComponent(slug)}`, { method: 'PUT', body, keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' } }).catch(() => {});
    };
    window.addEventListener('pagehide', pagehide);
    return () => {
      window.removeEventListener('pagehide', pagehide);
      clearTimeout(timer.current);
      if (dirty.current && !blocked.current) void flush();
    };
  }, [flush, slug, store]);

  /**
   * The canvas was renamed elsewhere: save nothing more under the old slug and hand unsaved edits
   * to the editor that opens the new slug (through the localStorage mirror). When the rename only
   * changed the name, they are based on the renamed file, so they save there without a conflict.
   */
  const moveTo = useCallback(
    async (next: string) => {
      blocked.current = true;
      clearTimeout(timer.current);
      if (inFlight.current) await inFlight.current;
      if (dirty.current) {
        let fresh: CanvasDetail | null = null;
        try {
          fresh = await getCanvas(next);
        } catch {
          fresh = null;
        }
        const base = fresh && sameContent(fresh.doc, baseDoc.current) ? fresh.hash : baseHash.current;
        writePending(next, { doc: store.doc, baseHash: base, at: Date.now() });
      }
      clearPending(slug);
    },
    [slug, store],
  );

  /** The canvas was deleted: stop saving and forget unsaved edits, so they never surface in a later canvas with the same name. */
  const discard = useCallback(() => {
    blocked.current = true;
    clearTimeout(timer.current);
    clearPending(slug);
  }, [slug]);

  const resolve = useCallback(
    async (choice: 'mine' | 'disk' | 'copy') => {
      const current = conflict;
      if (!current) return;
      setConflict(null);
      blocked.current = false;
      if (choice === 'mine') {
        baseHash.current = current.hash;
        baseDoc.current = current.doc;
        dirty.current = true;
        await flush();
        return;
      }
      if (choice === 'copy') {
        try {
          const copy = await createCanvas(`${name} copy`, store.doc);
          callbacks.current.onCopied?.(copy);
        } catch (e) {
          setStatus('error');
          setError(e instanceof ApiError ? e.message : 'Could not save a copy');
          blocked.current = true;
          setConflict(current);
          return;
        }
      }
      replace(current);
    },
    [conflict, flush, name, replace, store],
  );

  return {
    status,
    error,
    conflict,
    /** Save now (Retry, or before a rename). Resolves when the save is done. */
    flush,
    retry: useCallback(() => {
      setStatus('saving');
      return flush();
    }, [flush]),
    resolve,
    /** Call when the canvas file changed (from `onCanvasEvent`). */
    check,
    moveTo,
    discard,
    isDirty: () => dirty.current,
  };
}
