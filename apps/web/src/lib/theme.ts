import { useSyncExternalStore } from 'react';

export const THEMES = ['system', 'light', 'dark', 'catalogue'] as const;
export type Theme = (typeof THEMES)[number];

/** `mixed`: titles are serif and the rest is sans. `serif`: what you read and write is serif too; menus and buttons stay sans. */
export const FONTS = ['mixed', 'serif', 'sans'] as const;
export type Fonts = (typeof FONTS)[number];

const query = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

/** A choice that this browser keeps, and that its other windows follow. The first value is the default. */
function choice<T extends string>(key: string, values: readonly T[]) {
  const read = (): T => {
    try {
      const value = localStorage.getItem(key);
      return values.find((v) => v === value) ?? values[0];
    } catch {
      return values[0];
    }
  };
  const it = {
    key,
    value: values[0],
    load: () => void (it.value = read()),
    set(value: T) {
      it.value = value;
      try {
        localStorage.setItem(key, value);
      } catch {
        // The choice still applies for this page when storage is unavailable.
      }
      apply();
    },
  };
  return it;
}
const theme = choice<Theme>('cabinet:theme', THEMES);
const fonts = choice<Fonts>('cabinet:fonts', FONTS);

function apply() {
  const root = document.documentElement;
  root.dataset.theme = theme.value === 'system' ? (query.matches ? 'dark' : 'light') : theme.value;
  root.dataset.fonts = fonts.value;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--color-sidebar').trim());
  for (const listener of listeners) listener();
}

export function installTheme() {
  theme.load();
  fonts.load();
  apply();
  query.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    const changed = [theme, fonts].filter((c) => event.key === null || event.key === c.key);
    for (const c of changed) c.load();
    if (changed.length) apply();
  });
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useTheme = () => useSyncExternalStore(subscribeTheme, () => theme.value);
export const setTheme = theme.set;
export const useFonts = () => useSyncExternalStore(subscribeTheme, () => fonts.value);
export const setFonts = fonts.set;
