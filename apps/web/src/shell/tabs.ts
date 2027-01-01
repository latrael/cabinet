// The tabs along the top. A tab is a ref (see core's layout.ts): `item:<id>`, `folder:Econ 101`, `home`…
import { useSyncExternalStore } from 'react';
import type { Ref } from '@cabinet/core/layout';

export type TabKey = Ref;

export interface TabState {
  tabs: TabKey[];
  active: TabKey | null;
}

const STORE = 'cabinet.tabs';

export const noteKey = (id: string): TabKey => `item:${id}`;
export const folderTab = (path: string): TabKey => `folder:${path}`;
export const tabNote = (key: TabKey): string | null => (key.startsWith('item:') ? key.slice('item:'.length) : null);
export const tabFolder = (key: TabKey): string | null => (key.startsWith('folder:') ? key.slice('folder:'.length) : null);

/** Showing something: switch to its tab, or put it in the current tab, or in a new one next to it. */
export function showTab(s: TabState, key: TabKey, newTab: boolean): TabState {
  if (s.tabs.includes(key)) return s.active === key ? s : { ...s, active: key };
  const at = s.active ? s.tabs.indexOf(s.active) : -1;
  if (at < 0) return { tabs: [...s.tabs, key], active: key };
  const tabs = [...s.tabs];
  tabs.splice(newTab ? at + 1 : at, newTab ? 0 : 1, key);
  return { tabs, active: key };
}

/** Closing the current tab moves to the one on its right, or else its left. */
export function closeTabs(s: TabState, gone: (key: TabKey) => boolean): TabState {
  const tabs = s.tabs.filter((t) => !gone(t));
  if (tabs.length === s.tabs.length) return s;
  if (!s.active || !gone(s.active)) return { ...s, tabs };
  const at = s.tabs.indexOf(s.active);
  const right = s.tabs.slice(at + 1).find((t) => !gone(t));
  const left = s.tabs
    .slice(0, at)
    .reverse()
    .find((t) => !gone(t));
  return { tabs, active: right ?? left ?? null };
}

/** Put a tab right before another one, or at the end. */
export function moveTab(s: TabState, key: TabKey, before: TabKey | null): TabState {
  if (key === before || !s.tabs.includes(key)) return s;
  const tabs = s.tabs.filter((t) => t !== key);
  const at = before ? tabs.indexOf(before) : -1;
  tabs.splice(at < 0 ? tabs.length : at, 0, key);
  return { ...s, tabs };
}

/** A renamed or moved folder keeps its tab, and so do the folders inside it. */
export function moveFolderTabs(s: TabState, from: string, to: string): TabState {
  const move = (k: TabKey) => {
    const f = tabFolder(k);
    return f !== null && (f === from || f.startsWith(from + '/')) ? folderTab(to + f.slice(from.length)) : k;
  };
  return { tabs: [...new Set(s.tabs.map(move))], active: s.active && move(s.active) };
}

/** The same thing under its proper name: a note opened by its slug, a folder by another spelling. */
export function replaceTab(s: TabState, from: TabKey, to: TabKey): TabState {
  if (from === to || !s.tabs.includes(from)) return s;
  const tabs = s.tabs.includes(to) ? s.tabs.filter((t) => t !== from) : s.tabs.map((t) => (t === from ? to : t));
  return { tabs, active: s.active === from ? to : s.active };
}

/** Each window keeps its own tabs, also when it is loaded again. A new one starts with those that were used last. */
function load(): TabState {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORE) ?? localStorage.getItem(STORE) ?? '') as TabState;
    const tabs = Array.isArray(s.tabs) ? [...new Set(s.tabs.filter((t) => typeof t === 'string' && !!t))] : [];
    return { tabs, active: s.active && tabs.includes(s.active) ? s.active : (tabs[0] ?? null) };
  } catch {
    return { tabs: [], active: null };
  }
}

let state: TabState | null = null;
const subs = new Set<() => void>();

export function getTabs(): TabState {
  return (state ??= load());
}

export function setTabs(next: TabState) {
  if (next === state) return;
  state = next;
  try {
    for (const store of [sessionStorage, localStorage]) store.setItem(STORE, JSON.stringify(next));
  } catch {
    /* private window: tabs last until it closes */
  }
  for (const fn of subs) fn();
}

export function useTabs(): TabState {
  return useSyncExternalStore((fn) => {
    subs.add(fn);
    return () => subs.delete(fn);
  }, getTabs);
}

/** Where each tab was last: the filters of a list, the month of a calendar. */
const places = new Map<TabKey, string>();
export const rememberPlace = (key: TabKey, href: string) => void places.set(key, href);
export const placeOf = (key: TabKey): string | undefined => places.get(key);

let wantNewTab = false;
/** Whatever opens next gets its own tab. */
export function openInNewTab() {
  wantNewTab = true;
}
export function takeNewTab(): boolean {
  const v = wantNewTab;
  wantNewTab = false;
  return v;
}

const fresh = new Set<string>();
/** A note just made in the app: its title is ready to type when it opens. */
export function markNew(id: string) {
  fresh.add(id);
}
export function takeNew(id: string): boolean {
  return fresh.delete(id);
}
