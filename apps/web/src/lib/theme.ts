import { useSyncExternalStore } from 'react';

export const THEMES = ['system', 'light', 'dark', 'catalogue'] as const;
export type Theme = (typeof THEMES)[number];

const key = 'cabinet:theme';
const query = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
let preference: Theme = 'system';

function readPreference(): Theme {
  try {
    const value = localStorage.getItem(key);
    return THEMES.find((theme) => theme === value) ?? 'system';
  } catch {
    return 'system';
  }
}

function applyTheme() {
  const theme = preference === 'system' ? (query.matches ? 'dark' : 'light') : preference;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--color-sidebar').trim());
  for (const listener of listeners) listener();
}

export function installTheme() {
  preference = readPreference();
  applyTheme();
  query.addEventListener('change', applyTheme);
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== key) return;
    preference = readPreference();
    applyTheme();
  });
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useTheme() {
  return useSyncExternalStore(subscribeTheme, () => preference);
}

export function setTheme(theme: Theme) {
  preference = theme;
  try {
    localStorage.setItem(key, theme);
  } catch {
    // The choice still applies for this page when storage is unavailable.
  }
  applyTheme();
}
