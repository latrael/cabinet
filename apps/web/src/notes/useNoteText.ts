import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api.ts';
import { toast } from '../lib/store.ts';
import type { useItem } from '../lib/useItem.ts';

const DRAFT = 'cabinet.draft.';
/** Blank lines at either end are not kept in the file, so they don't count as a difference. */
const trim = (s: string) => s.replace(/^\n+/, '').trimEnd();
export const sameText = (a: string, b: string) => trim(a) === trim(b);

export interface Draft {
  text: string;
  /** What the note said when these edits started. */
  base: string;
}

/** `idle` until the first edit. */
export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'offline';

export function readDraft(id: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT + id) ?? 'null') as Draft | null;
    return d && typeof d.text === 'string' && typeof d.base === 'string' ? d : null;
  } catch {
    return null;
  }
}

/** The view that saves a note. A note closed and opened again has a new one, and the old one stops. */
const owners = new Map<string, object>();

/** The server understood the request and said no, so sending it again won't help. */
const refused = (e: unknown): e is ApiError => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

/**
 * The text of an open note and its autosave.
 *
 * Saves run one after another, 0.7 s after you stop typing, and when the note is closed. Until the
 * server has an edit it is also kept in the browser, so a lost connection, a closed lid or a crash
 * loses nothing: the edit is sent when the server answers again, or restored the next time the note
 * opens. If the note changed somewhere else meanwhile, you choose which version to keep.
 */
export function useNoteText(it: ReturnType<typeof useItem>) {
  const item = it.data!.item;
  const id = item.id;
  const [initial] = useState(() => {
    const draft = readDraft(id);
    return draft && !sameText(draft.text, item.body) ? draft : { text: item.body.trimEnd(), base: item.body };
  });
  const [text, setText] = useState(initial.text);
  const [state, setState] = useState<SaveState>('idle');
  const now = useRef(initial.text);
  const base = useRef(initial.base);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const latest = useRef(it);
  latest.current = it;
  /** Waiting for a choice in the conflict dialog. */
  const blocked = useRef(false);
  const me = useRef({});

  const keepDraft = useCallback(() => {
    if (owners.get(id) !== me.current) return;
    try {
      if (!sameText(now.current, base.current)) localStorage.setItem(DRAFT + id, JSON.stringify({ text: now.current, base: base.current } satisfies Draft));
      else localStorage.removeItem(DRAFT + id);
    } catch {
      /* storage is full or off: autosave still runs */
    }
  }, [id]);

  const save = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const run = async () => {
      try {
        while (!sameText(now.current, base.current) && !blocked.current && owners.get(id) === me.current) {
          const value = now.current;
          const seen: { stale?: typeof item } = {};
          setState('saving');
          const res = await latest.current.mutate((cur) => {
            seen.stale = sameText(cur.body, base.current) || sameText(cur.body, value) ? undefined : cur;
            return seen.stale ? null : { body: value };
          });
          if (!res) {
            if (seen.stale) {
              blocked.current = true;
              latest.current.raiseConflict({ body: value }, seen.stale);
            }
            setState('unsaved');
            return;
          }
          base.current = value;
          keepDraft();
        }
        if (sameText(now.current, base.current)) setState((s) => (s === 'idle' ? s : 'saved'));
      } catch (e) {
        if (refused(e)) {
          setState('unsaved');
          if (e.status !== 404) toast(`Couldn’t save this note: ${e.message}`, { tone: 'error', ms: 8000 });
          return;
        }
        // The server didn't answer. The draft is safe in the browser; try again shortly.
        setState('offline');
        timer.current = setTimeout(() => void save(), 4000);
      }
    };
    running.current ??= run().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [id, keepDraft]);

  const change = useCallback(
    (value: string) => {
      now.current = value;
      setText(value);
      keepDraft();
      if (sameText(value, base.current)) return;
      latest.current.setDirty(true);
      setState((s) => (s === 'offline' ? s : 'unsaved'));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), 700);
    },
    [keepDraft, save],
  );

  const adopt = useCallback(
    (body: string) => {
      base.current = body;
      now.current = body.trimEnd();
      setText(now.current);
      keepDraft();
    },
    [keepDraft],
  );

  // The note changed on the server: take it over when there is nothing unsaved here.
  useEffect(() => {
    if (sameText(item.body, base.current)) return;
    if (sameText(now.current, base.current)) adopt(item.body);
    else if (sameText(item.body, now.current)) {
      base.current = item.body;
      keepDraft();
      setState('saved');
    }
  }, [item.hash, item.body, adopt, keepDraft]);

  // Edits restored from the browser go out right away; leaving the note saves what is left.
  useEffect(() => {
    owners.set(id, me.current);
    void save();
    const flush = () => void save();
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', flush);
      void save();
    };
  }, [id, save]);

  const resolve = useCallback(
    async (choice: 'mine' | 'disk' | 'copy') => {
      const conflict = latest.current.conflict;
      if (!conflict) return;
      const mine = now.current;
      conflict.mine.body = mine; // with whatever was typed since
      try {
        await latest.current.resolveConflict(choice);
      } catch (e) {
        // It changed again, or the server is away. Nothing is lost: saving again asks again.
        toast((e as Error).message, { tone: 'error', ms: 6000 });
        blocked.current = false;
        timer.current = setTimeout(() => void save(), 1500);
        return;
      }
      blocked.current = false;
      if (choice === 'mine') {
        base.current = mine;
        keepDraft();
        void save();
      } else adopt(conflict.current.body);
      setState('saved');
    },
    [adopt, keepDraft, save],
  );

  return { text, change, save, state, resolve };
}
