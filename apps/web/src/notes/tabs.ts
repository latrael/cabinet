import { useSyncExternalStore } from 'react';

/** `n:<note id>` or `f:<folder path>`. */
export type TabKey = string;

export interface TabState {
  tabs: TabKey[];
  active: TabKey | null;
}

const STORE = 'cabinet.notes.tabs';

export const noteKey = (id: string): TabKey => `n:${id}`;
export const folderTab = (path: string): TabKey => `f:${path}`;
export const tabNote = (key: TabKey): string | null => (key.startsWith('n:') ? key.slice(2) : null);
export const tabFolder = (key: TabKey): string | null => (key.startsWith('f:') ? key.slice(2) : null);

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

function load(): TabState {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '') as TabState;
    const tabs = Array.isArray(s.tabs) ? [...new Set(s.tabs.filter((t) => typeof t === 'string' && /^[nf]:/.test(t)))] : [];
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
    localStorage.setItem(STORE, JSON.stringify(next));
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

let wantNewTab = false;
/** The next note or folder that opens gets its own tab. */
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
