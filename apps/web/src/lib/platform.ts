import { openCapture, openPalette, setUi } from './store.ts';

/** The native Mac app (apps/mac) appends `CabinetMac/<version>` to its user agent. */
const MAC_APP = /\bCabinetMac\/([\w.+-]+)/;

export type MacCommand = 'capture' | 'palette' | 'search' | 'settings' | 'new-note' | 'close-tab' | 'home' | 'today' | 'new-tab' | 'toggle-sidebar';

/** What the page asks of the app's window. `ready` and `gone`: whether the page has a top bar to drag it by. */
type WindowMessage = 'ready' | 'gone' | 'drag' | 'double-click';

declare global {
  interface Window {
    /** Present only inside the Mac app. */
    cabinetMac?: {
      version: string;
      /** From the app's menu items. Says false when there was nothing to do, so the app can fall back (⌘W closes the window). */
      command: (name: MacCommand) => boolean | void;
      /** From the app when its window goes full screen and back, or the page is zoomed. */
      window: (state: { fullScreen: boolean; zoom: number }) => void;
    };
    webkit?: { messageHandlers?: { cabinetDrag?: { postMessage: (m: WindowMessage) => void } } };
  }
}

export function macAppVersion(ua: string = navigator.userAgent): string | null {
  return MAC_APP.exec(ua)?.[1] ?? null;
}

export function isMacApp(ua?: string): boolean {
  return macAppVersion(ua) !== null;
}

const CONTROLS = 'a, button, input, select, textarea, [role="tab"], [contenteditable="true"], [draggable="true"]';

/**
 * While the shell is on screen, `data-drag-window` marks what stands in for the window's title bar.
 * Apps from before this have no handler: they keep a strip along the top for themselves, and the
 * page leaves it free (see shell.css). Returns the way to stop.
 */
export function dragsWindow(): (() => void) | undefined {
  const app = window.webkit?.messageHandlers?.cabinetDrag;
  if (!app || !isMacApp()) return;
  const root = document.documentElement;
  const onDown = (e: MouseEvent) => {
    const el = e.target as Element;
    if (e.button !== 0 || e.ctrlKey || e.defaultPrevented || !el.closest('[data-drag-window]') || el.closest(CONTROLS)) return;
    // The cursor stays where you are writing.
    e.preventDefault();
    app.postMessage(e.detail === 2 ? 'double-click' : 'drag');
  };
  document.addEventListener('mousedown', onDown);
  root.classList.add('cabinet-drag');
  app.postMessage('ready');
  return () => {
    document.removeEventListener('mousedown', onDown);
    root.classList.remove('cabinet-drag');
    app.postMessage('gone');
  };
}

/**
 * Inside the Mac app: tag `<html>` with `cabinet-mac` (for the room the window's buttons need and to
 * hide web-only chrome) and install the bridge its menu items call.
 */
export function installPlatform(opts: { navigate: (to: string) => void }) {
  const version = macAppVersion();
  if (version === null) return;
  const root = document.documentElement;
  root.classList.add('cabinet-mac');

  // The page handles ⌘K and ⌘\ itself. If WebKit also passes the key to the app's menu, ignore
  // that echo, so what just opened doesn't close again.
  const handledAt: Record<string, number> = {};
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey) handledAt[e.key.toLowerCase()] = performance.now();
    },
    true,
  );
  const isEcho = (key: string) => performance.now() - (handledAt[key] ?? -Infinity) < 250;
  const tell = (name: string) => !window.dispatchEvent(new CustomEvent(name, { cancelable: true }));
  const go = (to: string) => {
    setUi({ palette: false, capture: null });
    opts.navigate(to);
    return true;
  };

  window.cabinetMac = {
    version,
    command(name) {
      switch (name) {
        case 'capture':
          openCapture();
          break;
        case 'palette':
          if (!isEcho('k')) openPalette();
          break;
        case 'search':
          // With the cursor in a note, ⌘F finds text in it; on a page with a search field it goes there.
          if (!tell('cabinet:find')) openPalette();
          break;
        case 'settings':
          go('/settings');
          break;
        case 'new-note':
          setUi({ palette: false, capture: null });
          // Made in the current folder. Before the shell is up, the address says it.
          if (!tell('cabinet:new-note')) opts.navigate('/notes?new=1');
          break;
        case 'close-tab':
          return tell('cabinet:close-tab');
        case 'home':
          return go('/');
        case 'today':
          return go('/today');
        case 'new-tab':
          openPalette({ how: 'tab' });
          return true;
        case 'toggle-sidebar':
          return isEcho('\\') || tell('cabinet:toggle-sidebar');
      }
    },
    window({ fullScreen, zoom }) {
      root.classList.toggle('cabinet-full-screen', fullScreen);
      root.style.setProperty('--app-zoom', String(zoom));
    },
  };
}
