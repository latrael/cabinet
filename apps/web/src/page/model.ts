// What every page is made from: the open item, its kind and its picture, and small pure helpers for its fields.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { fieldList, fieldsOf, kindForType, kindOf, linkTarget, type FieldValue, type Kind, type KindField } from '@cabinet/core/kinds';
import { linkKey } from '@cabinet/core/links';
import type { Item, ItemSummary } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { coverOf } from '../lib/pictures.ts';
import { toast } from '../lib/store.ts';
import type { useItem } from '../lib/useItem.ts';
import type { useNoteText } from '../notes/useNoteText.ts';
import { getBeside } from '../shell/beside.ts';

export type It = ReturnType<typeof useItem>;
export type NoteText = ReturnType<typeof useNoteText>;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** An open item the way lists have it, so everything that takes a summary can show it. */
export function asSummary(item: Item): ItemSummary {
  const fm = item.frontmatter as Record<string, unknown>;
  const source = (fm.source ?? {}) as Record<string, unknown>;
  const { id, path, slug, type, title, status, created, updated, why, tags, collections } = item;
  return { id, path, slug, type, title, status, created, updated, why, tags, collections, url: text(source.url), site: text(source.site), cover: text(fm.cover), attachment: text(fm.attachment), kind: text(fm.kind)?.toLowerCase(), fields: fieldsOf(fm) };
}

export interface PageModel {
  it: It;
  item: Item;
  summary: ItemSummary;
  kind: Kind;
  kinds: Kind[];
  cover: string | undefined;
  /** Save frontmatter. A function gets what is there now, so an edit made meanwhile isn't undone. `null` removes a key. */
  set: (change: Record<string, unknown> | ((now: Record<string, unknown>) => Record<string, unknown>)) => void;
  setKind: (id: string) => void;
}

export function usePage(it: It): PageModel {
  const { item } = it.data!;
  const kinds = useKinds();
  const summary = useMemo(() => asSummary(item), [item]);
  const kind = kindOf(summary, kinds);
  const set: PageModel['set'] = (change) =>
    void it.mutate((cur) => ({ frontmatter: typeof change === 'function' ? change(cur.frontmatter as Record<string, unknown>) : change })).catch((e: Error) => toast(`Couldn’t save that: ${e.message}`, { tone: 'error', ms: 6000 }));
  return { it, item, summary, kind, kinds, cover: coverOf(summary, kind), set, setKind: (id) => set({ kind: id === kindForType(item.type, kinds) ? null : id }) };
}

// ------------------------------------------------------------ fields

const sameTarget = (value: string, slug: string) => {
  const t = linkTarget(value);
  return t !== null && linkKey(t) === linkKey(slug);
};

/** A list of links with one more. */
export const withLink = (v: FieldValue | undefined, slug: string): string[] => {
  const list = fieldList(v);
  return list.some((x) => sameTarget(x, slug)) ? list : [...list, `[[${slug}]]`];
};
/** The list without one value, or null when nothing is left: an empty field isn't kept in the file. */
export const withoutValue = (v: FieldValue | undefined, value: string): string[] | null => {
  const list = fieldList(v).filter((x) => x !== value);
  return list.length ? list : null;
};

/** The fields of `from` that point at the item called `slug`. */
export const fieldsPointingAt = (from: Pick<ItemSummary, 'fields'>, kind: Pick<Kind, 'fields'>, slug: string): KindField[] =>
  kind.fields.filter((f) => fieldList(from.fields?.[f.id]).some((v) => sameTarget(v, slug)));

/** What was typed for progress: "4/12", "4 of 12", or "12" for none of 12 yet. Null when it can't be read. */
export function readProgress(typed: string): string | null {
  const m = /^\s*(?:(\d{1,5})\s*(?:\/|of)\s*)?(\d{1,5})\s*$/i.exec(typed);
  if (!m || Number(m[2]) < 1) return null;
  return `${Math.min(Number(m[1] ?? 0), Number(m[2]))}/${Number(m[2])}`;
}

/** A web address as you would write it, with `https://` when it was left out. Null when it isn't one. */
export function readUrl(typed: string): string | null {
  const t = typed.trim();
  const url = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  return /^(https?:\/\/[^\s/]+\.?[^\s]*|mailto:\S+@\S+)$/i.test(url) && URL.canParse(url) ? url : null;
}
/** The short form of an address: no `https://`, no `www.`, no last slash. */
export const shortUrl = (url: string) => url.replace(/^(https?:\/\/(www\.)?|mailto:)/i, '').replace(/\/$/, '');

// ------------------------------------------------------------ shown or not

const KEY = 'cabinet.page.fields';
const subs = new Set<() => void>();
let shown: boolean | null = null;
function fieldsShown(): boolean {
  try {
    return (shown ??= localStorage.getItem(KEY) !== '0');
  } catch {
    return (shown ??= true);
  }
}
/** The fields beside the text, shown or not: one choice for every page, remembered in this browser. */
export function useFieldsShown(): [boolean, (v: boolean) => void] {
  const v = useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => subs.delete(fn);
  }, fieldsShown);
  return [
    v,
    (next) => {
      shown = next;
      try {
        localStorage.setItem(KEY, next ? '1' : '0');
      } catch {
        /* fine for this visit */
      }
      for (const fn of subs) fn();
    },
  ];
}

/** True when the element is narrower than `limit`. One that is out of sight keeps its last answer. */
export function useNarrow(el: RefObject<HTMLElement | null>, limit: number): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < limit);
  useEffect(() => {
    if (!el.current) return;
    const seen = new ResizeObserver(([e]) => {
      const w = e.contentRect.width;
      if (w) setNarrow(w < limit);
    });
    seen.observe(el.current);
    return () => seen.disconnect();
  }, [el, limit]);
  return narrow;
}

// ------------------------------------------------------------ two pages at once

let usedBeside = false;
if (typeof window !== 'undefined') {
  const used = (e: Event) => {
    const el = e.target as Element | null;
    // A menu or a dialog belongs to the page it was opened from.
    if (el?.closest && !el.closest('[data-radix-popper-content-wrapper], [role="dialog"]')) usedBeside = !!el.closest('.sh-beside');
  };
  window.addEventListener('pointerdown', used, true);
  window.addEventListener('focusin', used, true);
}

/** Runs `fn` for a key only when it is meant for this page: of the two that can be open, the one last clicked or typed in. */
export function usePageKey(active: boolean, beside: boolean, fn: (e: KeyboardEvent) => void) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const inBeside = usedBeside && getBeside()?.tool === 'page';
      if (inBeside === beside && !e.defaultPrevented) latest.current(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, beside]);
}
