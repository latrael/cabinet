import { openCapture, setUi } from './store.ts';

/** The native Mac app (apps/mac) appends `CabinetMac/<version>` to its user agent. */
const MAC_APP = /\bCabinetMac\/([\w.+-]+)/;

export type MacCommand = 'capture' | 'palette' | 'search' | 'settings' | 'new-note' | 'close-tab';

declare global {
  interface Window {
    /** Present only inside the Mac app. The app calls `command()` from its menu items. */
    cabinetMac?: { version: string; /** False when there was nothing to do, so the app can fall back (⌘W closes the window). */ command: (name: MacCommand) => boolean | void };
  }
}

export function macAppVersion(ua: string = navigator.userAgent): string | null {
  return MAC_APP.exec(ua)?.[1] ?? null;
}

export function isMacApp(ua?: string): boolean {
  return macAppVersion(ua) !== null;
}

/**
 * Inside the Mac app: tag `<html>` with `cabinet-mac` (for title-bar padding and to hide
 * web-only chrome) and install the bridge its menu items (⌘N ⌘K ⌘F ⌘,) call.
 */
export function installPlatform(opts: { navigate: (to: string) => void }) {
  const version = macAppVersion();
  if (version === null) return;
  document.documentElement.classList.add('cabinet-mac');

  // The page handles ⌘K itself (AppShell). If WebKit also passes the key to the app's
  // menu, ignore that echo so the palette doesn't close and reopen.
  let pageHandledPaletteAt = -Infinity;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey && e.key.toLowerCase() === 'k') pageHandledPaletteAt = performance.now();
    },
    true,
  );

  window.cabinetMac = {
    version,
    command(name) {
      switch (name) {
        case 'capture':
          openCapture();
          break;
        case 'palette':
          if (performance.now() - pageHandledPaletteAt < 250) return;
          setUi({ palette: true, paletteMode: 'search', capture: null });
          break;
        case 'search':
          // With the cursor in a note, ⌘F finds text in it.
          if (!window.dispatchEvent(new CustomEvent('cabinet:find', { cancelable: true }))) break;
          setUi({ palette: false, capture: null });
          opts.navigate('/search');
          break;
        case 'settings':
          setUi({ palette: false, capture: null });
          opts.navigate('/settings');
          break;
        case 'new-note':
          setUi({ palette: false, capture: null });
          // The open notes page makes it in the current folder; from anywhere else, go there first.
          if (window.dispatchEvent(new CustomEvent('cabinet:new-note', { cancelable: true }))) opts.navigate('/notes?new=1');
          break;
        case 'close-tab':
          return !window.dispatchEvent(new CustomEvent('cabinet:close-tab', { cancelable: true }));
      }
    },
  };
}
