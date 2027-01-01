import { useCallback, useEffect, useRef, useState } from 'react';
import { DAY_KIND } from '@cabinet/core/kinds';
import { refused, type Item } from '../lib/api.ts';
import { onLibraryEvent } from '../lib/events.ts';
import { holdText } from '../lib/open-text.ts';
import { toast } from '../lib/store.ts';
import type { useItem } from '../lib/useItem.ts';
import { dropDrafts, holdView, leftDrafts, newView, readDrafts, sameText, toEdit, writeDraft } from './drafts.ts';

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** `idle` until the first edit. `gone`: the note was deleted somewhere else, with edits here that it doesn't have. */
export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'offline' | 'gone';

/** The view that saves a note. A note closed and opened again has a new one, and the old one stops. */
interface Owner {
  /** What it is sending to the server right now. */
  sending: string | null;
}
const owners = new Map<string, Owner>();

/** The part of an item's body that is edited, when it isn't all of it: a saved article has the owner's notes and its own text. */
export interface TextPart {
  read: (item: Pick<Item, 'body' | 'type'>) => string;
  /** The whole body, with this as the part. */
  write: (item: Pick<Item, 'body' | 'type'>, text: string) => string;
}
const WHOLE: TextPart = { read: (i) => i.body, write: (_, text) => text };

interface NoteTextOptions {
  /** Only this part of the body is the text, and the file keeps its name when the title changes. */
  part?: TextPart;
  /** Nobody is asked which version to keep: this puts both edits in one text. Such a note can be open twice at once. */
  merge?: (base: string, mine: string, theirs: string) => string;
  /** One more id the note is known by. */
  also?: string;
}

/** What an open note starts with: edits left in the browser by an earlier visit, or the note as it is. */
export function startingPoint(id: string, item: { title: string; body: string }, merge?: NoteTextOptions['merge']) {
  // What is open twice keeps its own text in both, until one of them is closed.
  const drafts = merge ? leftDrafts(id) : readDrafts(id);
  const saved = (d: (typeof drafts)[number]) => sameText(d.text, item.body) && (d.title === d.baseTitle || d.title === item.title);
  const left = drafts.filter((d) => !saved(d));
  if (merge && left.length) {
    // It was open twice: everything that was typed goes in, the oldest first.
    const text = left.reduceRight((now, d) => merge(d.base, d.text, now), item.body);
    return { text: toEdit(text), base: item.body, name: left.find((d) => d.title !== d.baseTitle)?.title ?? null, used: drafts.map((d) => d.key) };
  }
  // One draft at a time. Another that is left comes up the next time the note opens.
  const draft = drafts.find((d) => !saved(d));
  const used = drafts.filter((d) => d === draft || saved(d)).map((d) => d.key);
  if (!draft) return { text: toEdit(item.body), base: item.body, name: null, used };
  return { text: draft.text, base: draft.base, name: draft.title === draft.baseTitle ? null : draft.title, used };
}

/**
 * The title and text of an open note, and their autosave.
 *
 * Saves run one after another: 0.7 s after you stop typing, when you leave the title, and when the
 * note is closed. Until the server has an edit it is also kept in the browser, so a lost
 * connection, a closed lid or a crash loses nothing: the edit is sent when the server answers
 * again, or restored the next time the note opens. If the note changed somewhere else meanwhile,
 * you choose which version to keep.
 */
export function useNoteText(it: ReturnType<typeof useItem>, { part = WHOLE, merge, also }: NoteTextOptions = {}) {
  const item = it.data!.item;
  const id = item.id;
  const body = part.read(item);
  const [view] = useState(newView);
  const [initial] = useState(() => startingPoint(id, { title: item.title, body }, merge));
  const [text, setText] = useState(initial.text);
  /** The title as typed, or null when it is the note's own. */
  const [name, setName] = useState<string | null>(initial.name);
  const [state, setState] = useState<SaveState>('idle');
  const now = useRef(initial.text);
  const base = useRef(initial.base);
  const nowName = useRef(initial.name);
  const baseName = useRef(item.title);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const latest = useRef(it);
  latest.current = it;
  /** Waiting for a choice in the conflict dialog. */
  const blocked = useRef(false);
  const me = useRef<Owner>({ sending: null });
  const mounted = useRef(true);
  const merging = useRef(merge);
  merging.current = merge;
  /** What a save sent that wasn't answered. If the note says this, it is our own edit that arrived after all. */
  const sent = useRef<string | null>(null);
  /** What the view that had this note before was still sending when it moved here: no one else's edit. */
  const handed = useRef<string | null>(null);

  /** A new title that the server doesn't have. */
  const newName = useCallback(() => {
    const t = oneLine(nowName.current ?? '');
    return t && t !== baseName.current ? t : null;
  }, []);
  const unsaved = useCallback(() => !sameText(now.current, base.current) || newName() !== null, [newName]);

  const keepDraft = useCallback(() => {
    // One that can be open twice has text of its own in both.
    if (!merging.current && owners.get(id) !== me.current) return true;
    return writeDraft(id, unsaved() ? { text: now.current, base: base.current, title: newName() ?? baseName.current, baseTitle: baseName.current } : null, view);
  }, [id, newName, unsaved, view]);

  const save = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const run = async () => {
      try {
        while (unsaved() && !blocked.current && (owners.get(id) === me.current || (merging.current && mounted.current))) {
          const value = now.current;
          const edited = !sameText(value, base.current);
          const title = newName();
          const from = base.current;
          const seen: { stale?: typeof item; both?: string } = {};
          setState((s) => (s === 'gone' ? s : 'saving'));
          const res = await latest.current.mutate((cur) => {
            const theirs = part.read(cur);
            const known = [from, value, handed.current].some((t) => t !== null && sameText(theirs, t));
            seen.stale = !edited || known ? undefined : cur;
            seen.both = undefined;
            if (seen.stale && merging.current) {
              if (sent.current === null || !sameText(theirs, sent.current)) seen.both = merging.current(from, value, theirs);
              seen.stale = undefined;
            }
            if (seen.stale) return null;
            const next = seen.both ?? value;
            if (edited) me.current.sending = sent.current = next;
            return { ...(edited && { body: part.write(cur, next) }), ...(title !== null && { frontmatter: { title }, renameFile: part === WHOLE }) };
          });
          if (!res) {
            blocked.current = true;
            if (seen.stale) latest.current.raiseConflict({ body: part.write(seen.stale, value) }, seen.stale);
            setState('unsaved');
            return;
          }
          sent.current = null;
          if (edited) {
            base.current = seen.both ?? value;
            handed.current = null;
          }
          // With what was typed since.
          if (seen.both !== undefined) setText((now.current = merging.current!(value, now.current, seen.both)));
          if (title !== null) {
            baseName.current = title;
            if (nowName.current === title) setName((nowName.current = null));
          }
          keepDraft();
        }
        if (!unsaved()) setState((s) => (s === 'idle' ? s : 'saved'));
      } catch (e) {
        if (refused(e)) {
          setState(e.status === 404 ? 'gone' : 'unsaved');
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
      me.current.sending = null;
    });
    return running.current;
  }, [id, keepDraft, newName, part, unsaved]);

  /** Something was typed: keep it here at once. `offline` and `gone` stay until a save says otherwise. */
  const typed = useCallback(() => {
    if (merging.current) owners.set(id, me.current);
    keepDraft();
    if (unsaved()) setState((s) => (s === 'offline' || s === 'gone' ? s : 'unsaved'));
    else setState((s) => (s === 'unsaved' ? 'saved' : s));
  }, [id, keepDraft, unsaved]);

  const saveSoon = useCallback(() => {
    latest.current.setDirty(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 700);
  }, [save]);

  /** `was`: what the editor said before this edit. An edit from elsewhere may not have reached it yet. */
  const change = useCallback(
    (next: string, was?: string) => {
      const value = merging.current && was !== undefined && was !== now.current ? merging.current(was, next, now.current) : next;
      now.current = value;
      setText(value);
      typed();
      if (!sameText(value, base.current)) saveSoon();
    },
    [saveSoon, typed],
  );

  /** The title as it is typed. It is saved when you leave it: the file is renamed along with it. */
  const setTitle = useCallback(
    (value: string | null) => {
      setName((nowName.current = value));
      typed();
    },
    [typed],
  );
  const saveTitle = useCallback(() => {
    if (newName() === null) setTitle(null);
    void save();
  }, [newName, save, setTitle]);

  const adopt = useCallback(
    (body: string) => {
      base.current = body;
      now.current = toEdit(body);
      setText(now.current);
      keepDraft();
    },
    [keepDraft],
  );

  // The note changed on the server: take it over when there is nothing unsaved here.
  useEffect(() => {
    if (sameText(body, base.current)) return;
    const moved = handed.current !== null && sameText(body, handed.current);
    if (merging.current) {
      // A save that is running looks at what is there by itself.
      if (running.current) return;
      if (!moved && (sent.current === null || !sameText(body, sent.current))) setText((now.current = merging.current(base.current, now.current, body)));
      sent.current = null;
      base.current = body;
      keepDraft();
      if (unsaved()) saveSoon();
      else setState((s) => (s === 'idle' ? s : 'saved'));
    } else if (sameText(now.current, base.current)) adopt(body);
    else if (sameText(body, now.current) || moved) {
      base.current = body;
      keepDraft();
      if (!unsaved()) setState('saved');
    }
  }, [item.hash, body, adopt, keepDraft, saveSoon, unsaved]);
  useEffect(() => {
    baseName.current = item.title;
    keepDraft();
  }, [item.title, keepDraft]);

  // Edits restored from the browser go out right away; leaving the note saves what is left.
  useEffect(() => {
    const before = owners.get(id);
    if (before !== me.current) handed.current = before?.sending ?? null;
    owners.set(id, me.current);
    mounted.current = true;
    const used = [...initial.used];
    if (merging.current) {
      // What was on screen a moment ago (Home, before its day opened in full) closed with text that isn't saved.
      const left = leftDrafts(id).filter((d) => !used.includes(d.key) && !sameText(d.text, base.current));
      for (const d of left.reverse()) now.current = toEdit(merging.current(d.base, d.text, now.current));
      if (left.length) setText(now.current);
      used.push(...left.map((d) => d.key));
    }
    if (keepDraft()) dropDrafts(id, used, view);
    const close = holdView(view);
    void save();
    const flush = () => void save();
    // Deleted, and back again: moved by another program, or restored.
    const back = onLibraryEvent((e) => e.id === id && (e.kind === 'created' || e.kind === 'updated') && void save());
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', flush);
    return () => {
      mounted.current = false;
      close();
      back();
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', flush);
      void save();
    };
  }, [id, initial, keepDraft, save, view]);

  // A task ticked or added from a list goes into this text.
  const day = (item.frontmatter as Record<string, unknown>).kind === DAY_KIND ? item.slug : null;
  useEffect(
    () =>
      holdText([id, ...(day ? [`day:${day}`] : []), ...(also ? [also] : [])], {
        read: () => now.current,
        write: (value) => {
          if (value !== now.current) change(toEdit(value));
          return save();
        },
      }),
    [also, change, day, id, save],
  );

  const resolve = useCallback(
    async (choice: 'mine' | 'disk' | 'copy') => {
      const conflict = latest.current.conflict;
      if (!conflict) return;
      const mine = now.current;
      conflict.mine.body = part.write(conflict.current, mine); // with whatever was typed since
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
      } else adopt(part.read(conflict.current));
      setState('saved');
      void save(); // a new title, if there is one
    },
    [adopt, keepDraft, part, save],
  );

  return { text, change, title: name ?? (item.title === 'Untitled' ? '' : item.title), setTitle, saveTitle, save, state, resolve };
}
