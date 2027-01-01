import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useMatches, useRouter, useRouterState } from '@tanstack/react-router';
import { defaultStringifySearch } from '@tanstack/react-router';
import { NOTE_KIND } from '@cabinet/core/kinds';
import type { Ref } from '@cabinet/core/layout';
import { CanvasDialogs } from '../canvas/CanvasDialogs.tsx';
import { CaptureSheet } from '../components/CaptureSheet.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { CommandPalette } from '../find/CommandPalette.tsx';
import { TOOLS_EVENT } from '../find/deeds.tsx';
import { KindEditor } from '../kinds/KindEditor.tsx';
import { onLibraryEvent, useLibraryEvents } from '../lib/events.ts';
import { activeHref, placeRef, refHref, refOf, useHere, useMake, useRefs } from '../lib/go.tsx';
import { useFoldable, useFoldKey, useRemembered } from '../lib/panel.ts';
import { dragsWindow } from '../lib/platform.ts';
import { getUi } from '../lib/store.ts';
import { readDrafts } from '../notes/drafts.ts';
import { BesidePanel } from './Beside.tsx';
import { closeBeside, getBeside, useBeside } from './beside.ts';
import { PhoneBar } from './PhoneBar.tsx';
import { Rail } from './Rail.tsx';
import { Sidebar, SIDEBAR } from './Sidebar.tsx';
import { TopBar } from './TopBar.tsx';
import { closeTabs, getTabs, moveFolderTabs, placeOf, rememberPlace, replaceTab, setTabs, showTab, tabNote, takeNewTab, useTabs } from './tabs.ts';
import './shell.css';

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** The page fills the sheet edge to edge and scrolls itself, if at all (a canvas, a note). */
    fullBleed?: boolean;
    /** The sheet scrolls, and the page sets its own width and margins. */
    bare?: boolean;
  }
}

/** Where the sidebar is a drawer (see shell.css). */
const PHONE = '(max-width: 760px)';
/** Where what is beside lies over the page (see shell.css). */
const NARROW = '(max-width: 1000px)';

/** Text typed in a note that is gone stays open until you say what to do with it. */
const hasDraft = (key: Ref) => !!tabNote(key) && readDrafts(tabNote(key)!).length > 0;

/** The tabs follow the address: whatever is on screen has the current tab. */
function useTabsFollow() {
  const router = useRouter();
  const here = useHere();
  // From the matched route, not `location`: that one changes a moment before the page does.
  const href = useRouterState({
    select: (s) => {
      const m = s.matches.at(-1);
      return m ? m.pathname + defaultStringifySearch(m.search as Record<string, unknown>) : '/';
    },
  });
  const beside = useBeside();
  const { tabs } = useTabs();
  const info = useRefs(tabs);
  const shown = here ? info(here) : undefined;
  /** An item has one proper address: not its slug, and for a daily note its day. */
  const proper = here && shown?.item ? placeRef(refOf(shown.item)) : here;

  const goToActive = useCallback(() => void router.navigate({ href: activeHref(), replace: true }), [router]);

  // The page Cabinet opens with gets a tab of its own. It doesn't take the place of the one you were on last time.
  const first = useRef(true);
  useEffect(() => {
    if (!here) return;
    const own = takeNewTab();
    setTabs(showTab(getTabs(), here, own || first.current));
    first.current = false;
    rememberPlace(here, href);
  }, [here, href]);

  useEffect(() => {
    if (!here || !proper || proper === here) return;
    setTabs(replaceTab(getTabs(), here, proper));
    void router.navigate({ href: refHref(proper), replace: true });
  }, [here, proper, router]);

  // The same note can't be open twice.
  useEffect(() => {
    if (here && beside?.ref === here) closeBeside();
  }, [beside, here]);

  useEffect(() => {
    document.title = here && here !== 'home' && shown?.title ? `${shown.title} · Cabinet` : 'Cabinet';
  }, [here, shown?.title]);

  // Tabs of what was deleted since the last visit, or somewhere else.
  const gone = tabs.filter((t) => t !== here && info(t).missing && !hasDraft(t));
  const goneKey = gone.join('\n');
  useEffect(() => {
    if (goneKey) setTabs(closeTabs(getTabs(), (k) => goneKey.split('\n').includes(k)));
  }, [goneKey]);
  useEffect(
    () =>
      onLibraryEvent((e) => {
        const before = getTabs();
        if (e.kind === 'deleted' && e.id) {
          const ref = `item:${e.id}`;
          setTabs(closeTabs(before, (k) => k === ref && !hasDraft(k)));
          if (getBeside()?.ref === ref && !hasDraft(ref)) closeBeside();
        } else if (e.kind === 'folders' && e.oldPath) setTabs(moveFolderTabs(before, e.oldPath, e.path));
        if (getTabs().active !== before.active) goToActive();
      }),
    [goToActive],
  );

  const show = useCallback((key: Ref) => void router.navigate({ href: placeOf(key) ?? refHref(key) }), [router]);
  // Where what is beside lies over the page, it makes way for the next one. Not when it was opened along with it.
  const was = useRef({ href, beside });
  useEffect(() => {
    const before = was.current;
    was.current = { href, beside };
    if (before.href !== href && beside && before.beside === beside && window.matchMedia(NARROW).matches) closeBeside();
  }, [beside, href]);

  const close = useCallback(
    (which: (key: Ref) => boolean) => {
      const before = getTabs();
      setTabs(closeTabs(before, which));
      if (getTabs().active !== before.active) goToActive();
    },
    [goToActive],
  );
  return { show, close, href };
}

/** Sidebar, tabs, the page on its sheet, something beside it and the tools on the right. */
export function Shell() {
  useLibraryEvents();
  const fullBleed = useMatches({ select: (all) => all.some((m) => m.staticData?.fullBleed) });
  const bare = useMatches({ select: (all) => all.some((m) => m.staticData?.bare) });
  const { show, close, href } = useTabsFollow();
  const make = useMake();
  const beside = useBeside();

  const fold = useFoldable(SIDEBAR);
  const panel = useRef<HTMLElement>(null);
  const [drawer, setDrawer] = useState(false);
  const [rail, setRail] = useRemembered('cabinet.rail', () => true);
  const toggleSide = () => (window.matchMedia(PHONE).matches ? setDrawer(!drawer) : fold.setOpen(!fold.open));
  useFoldKey(false, toggleSide);
  const latestToggle = useRef(toggleSide);
  useEffect(() => {
    latestToggle.current = toggleSide;
  });

  // Going somewhere closes the drawer.
  const [seen, setSeen] = useState(href);
  if (seen !== href) {
    setSeen(href);
    setDrawer(false);
  }

  // The drawer has the keyboard while it is open, and Escape closes it.
  useEffect(() => {
    if (!drawer) return;
    const from = document.activeElement as HTMLElement | null;
    const side = panel.current;
    side?.querySelector<HTMLElement>('nav a')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (side?.contains(document.activeElement)) from?.focus({ preventScroll: true });
    };
  }, [drawer]);

  useEffect(() => dragsWindow(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !e.ctrlKey) return;
      const s = getTabs();
      if (s.tabs.length < 2 || !s.active) return;
      e.preventDefault();
      const at = s.tabs.indexOf(s.active) + (e.shiftKey ? -1 : 1);
      show(s.tabs[(at + s.tabs.length) % s.tabs.length]);
    };
    // From the Mac app's menu. Saying "handled" stops what it does otherwise (closing the window).
    const onNew = (e: Event) => {
      e.preventDefault();
      void make(NOTE_KIND, getUi().folder ? { folder: getUi().folder } : {});
    };
    const onClose = (e: Event) => {
      // What lies over the page goes first: the search, a window, a menu.
      if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) {
        e.preventDefault();
        return void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      const { tabs, active } = getTabs();
      if (!active || (tabs.length === 1 && active === 'home')) return;
      e.preventDefault();
      close((k) => k === active);
    };
    const onSide = (e: Event) => {
      e.preventDefault();
      latestToggle.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('cabinet:toggle-sidebar', onSide);
    window.addEventListener('cabinet:new-note', onNew);
    window.addEventListener('cabinet:close-tab', onClose);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('cabinet:toggle-sidebar', onSide);
      window.removeEventListener('cabinet:new-note', onNew);
      window.removeEventListener('cabinet:close-tab', onClose);
    };
  }, [close, make, show]);

  const hideTools = () => {
    setRail(false);
    closeBeside();
  };
  // Asked for from the search.
  useEffect(() => {
    const onTools = () => {
      setRail(!rail);
      if (rail) closeBeside();
    };
    window.addEventListener(TOOLS_EVENT, onTools);
    return () => window.removeEventListener(TOOLS_EVENT, onTools);
  }, [rail, setRail]);

  return (
    <div className="sh" data-side={fold.open || undefined} data-rail={rail || undefined} data-full-bleed={fullBleed || undefined} data-drawer={drawer || undefined} style={{ '--sh-side': `${fold.width}px` } as React.CSSProperties}>
      <Sidebar panel={panel} fold={fold} onHide={() => (drawer ? setDrawer(false) : fold.setOpen(false))} />
      <button type="button" className="sh-veil" aria-label="Close" tabIndex={-1} onClick={() => setDrawer(false)} />
      <TopBar side={fold.open} onSide={() => fold.setOpen(true)} rail={rail} onRail={() => setRail(true)} onShow={show} onClose={close} />
      <div className="sh-stage">
        <main className="sh-sheet">
          {fullBleed ? (
            <Outlet />
          ) : (
            <div className="sh-scroll" data-scroll-restoration-id="sheet">
              {bare ? (
                <Outlet />
              ) : (
                <div className="sh-page">
                  <Outlet />
                </div>
              )}
            </div>
          )}
        </main>
        {beside && <BesidePanel beside={beside} />}
      </div>
      <Rail onHide={hideTools} />
      <PhoneBar more={drawer} onMore={() => setDrawer(!drawer)} />
      <CaptureSheet />
      <CommandPalette />
      <CanvasDialogs />
      <KindEditor />
      <Toasts />
    </div>
  );
}
