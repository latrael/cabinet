// Getting around. Everything in Cabinet has a ref (`item:<id>`, `kind:project`, `day:2026-12-31`, `home`; see
// core's layout.ts). Links, tabs, pins and menus all open refs with `RefLink` or `useGo`.
import { createContext, useCallback, useContext, useMemo, type AnchorHTMLAttributes, type DragEvent, type MouseEvent } from 'react';
import { defaultStringifySearch, useRouter, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { dayTitle, isDay } from '@cabinet/core/days';
import { parseFind, sayFind } from '@cabinet/core/find';
import { DAY_KIND, kindOf, shortTitle, type Color, type Kind } from '@cabinet/core/kinds';
import { parseRef, type Place, type Ref } from '@cabinet/core/layout';
import { folderName } from '@cabinet/core/notes';
import type { ItemSummary } from '@cabinet/core/types';
import { canOpenBeside, closeBeside, followBeside, getBeside, openBeside } from '../shell/beside.ts';
import { getTabs, markNew, openInNewTab, placeOf } from '../shell/tabs.ts';
import { canvasesQuery } from './api.ts';
import { createOfKind, knownItem, learn, today, useKinds, useKindsReady, useSummaries, useToday } from './base.ts';
import { writeLibraryItemDrag } from './library-drag.ts';
import { coverOf } from './pictures.ts';
import { openCanvasDialog, openCapture, toast } from './store.ts';

/** In the current tab, in a new one, or in the panel beside. */
export type How = 'tab' | 'beside';
/** ⌘-click opens a tab, ⇧-click opens beside. */
export const howOf = (e: Pick<MouseEvent | KeyboardEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>): How | undefined => (e.metaKey || e.ctrlKey ? 'tab' : e.shiftKey ? 'beside' : undefined);

// ------------------------------------------------------------ refs and addresses

const PLACES: Record<Place, { href: string; title: string; icon: string; color: Color }> = {
  home: { href: '/', title: 'Home', icon: 'home', color: 'gray' },
  today: { href: '/today', title: 'Today', icon: 'calendar-days', color: 'pink' },
  tasks: { href: '/tasks', title: 'Tasks', icon: 'circle-check', color: 'red' },
  library: { href: '/library', title: 'Library', icon: 'library', color: 'gray' },
  folders: { href: '/notes', title: 'Folders', icon: 'folders', color: 'gray' },
  inbox: { href: '/inbox', title: 'Inbox', icon: 'inbox', color: 'blue' },
  canvases: { href: '/canvases', title: 'Canvases', icon: 'frame', color: 'teal' },
  graph: { href: '/graph', title: 'Graph', icon: 'waypoints', color: 'gray' },
  chat: { href: '/chat', title: 'Ask', icon: 'message-circle', color: 'gray' },
  profile: { href: '/profile', title: 'Profile', icon: 'user-round', color: 'gray' },
  settings: { href: '/settings', title: 'Settings', icon: 'settings', color: 'gray' },
};

/** The ref an item goes by. A daily note is its day. */
export const refOf = (item: Pick<ItemSummary, 'id' | 'kind' | 'slug'>): Ref => (item.kind === DAY_KIND && isDay(item.slug) ? `day:${item.slug}` : `item:${item.id}`);

/** Today's note and the Today page are one place. */
export const placeRef = (ref: Ref): Ref => (ref === `day:${today()}` ? 'today' : ref);

/** The address of a ref. Pass the item when you have it: notes and other items have their own pages. */
export function refHref(ref: Ref, item?: Pick<ItemSummary, 'type'>): string {
  const r = parseRef(ref);
  if (!r) return '/';
  const e = encodeURIComponent;
  switch (r.type) {
    case 'place':
      return PLACES[r.value].href;
    case 'item':
      return `/${(item ?? knownItem(r.value))?.type === 'note' ? 'notes' : 'item'}/${e(r.value)}`;
    case 'kind':
      return `/k/${e(r.value)}`;
    case 'canvas':
      return `/canvases/${e(r.value)}`;
    case 'day':
      return r.value === today() ? '/today' : `/day/${e(r.value)}`;
    case 'folder':
      return `/notes${defaultStringifySearch({ folder: r.value })}`;
    case 'search':
      return `/find${defaultStringifySearch({ q: r.value })}`;
  }
}

/** The ref an address shows, or null for a page that isn't a place of its own. */
export function refAt(pathname: string, search: Record<string, unknown>): Ref | null {
  const [, first = '', rest = ''] = /^\/([^/]*)(?:\/(.*?))?\/?$/.exec(pathname) ?? [];
  const value = decodeURIComponent(rest);
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (first) {
    case '':
      return 'home';
    case 'day':
      return value === today() ? 'today' : isDay(value) ? `day:${value}` : null;
    case 'k':
      return value ? `kind:${value}` : null;
    case 'find':
      return text(search.q) ? `search:${text(search.q)}` : null;
    case 'item':
      return value ? `item:${value}` : null;
    case 'notes':
      return value ? `item:${value}` : text(search.folder) ? `folder:${text(search.folder)}` : 'folders';
    case 'canvases':
      return value ? `canvas:${value}` : 'canvases';
    case 'capture':
      return null;
    default: {
      const place = Object.entries(PLACES).find(([, p]) => p.href === `/${first}`);
      return place ? place[0] : null;
    }
  }
}

/** What the main sheet shows. */
export function useHere(): Ref | null {
  return useRouterState({
    select: (s) => {
      const m = s.matches.at(-1);
      return refAt(m?.pathname ?? s.location.pathname, (s.matches.find((x) => x.routeId === '/notes') ?? m)?.search ?? {});
    },
  });
}

/** Where to go after tabs were closed or renamed: what the current tab showed last, or Home. */
export function activeHref(): string {
  const { active } = getTabs();
  return active ? (placeOf(active) ?? refHref(active)) : '/';
}

// ------------------------------------------------------------ opening things

export interface GoOptions {
  item?: Pick<ItemSummary, 'type'>;
  /** Scroll to this heading. */
  heading?: string;
  replace?: boolean;
}

/** True in the page beside a canvas: links there stay beside, so the canvas stays where it is. */
export const LinksStayBeside = createContext(false);

/** `go(ref)`, `go(ref, 'tab')`, `go(ref, 'beside')`. */
export function useGo() {
  const router = useRouter();
  const stay = useContext(LinksStayBeside);
  return useCallback(
    (to: Ref, how?: How, opts: GoOptions = {}) => {
      const ref = placeRef(to);
      const shown = getTabs().active;
      if (stay && !how && canOpenBeside(ref) && ref !== getBeside()?.ref) return followBeside(ref);
      if (how === 'beside' && canOpenBeside(ref) && ref !== shown) return openBeside(ref);
      // Opened in full: it can't stay beside as well.
      if (getBeside()?.ref === ref) closeBeside();
      if (how === 'tab' && ref !== shown && !getTabs().tabs.includes(ref)) openInNewTab();
      void router.navigate({ href: refHref(ref, opts.item) + (opts.heading ? `#${encodeURIComponent(opts.heading)}` : ''), replace: opts.replace });
    },
    [router, stay],
  );
}

export const REF_MIME = 'application/x-cabinet-ref';
/** Dragging a row: pins take the ref, a canvas takes the item. */
export function dragRef(e: DragEvent, ref: Ref, item?: Pick<ItemSummary, 'id' | 'title'>) {
  if (item) writeLibraryItemDrag(e.dataTransfer, item);
  e.dataTransfer.setData(REF_MIME, ref);
  e.dataTransfer.effectAllowed = 'copyMove';
}

interface RefLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: Ref;
  item?: Pick<ItemSummary, 'id' | 'type' | 'title'>;
  /** Where a plain click opens it. */
  how?: How;
  /** Called after it was asked to open, for menus and panels that close then. */
  onGo?: () => void;
  ref?: React.Ref<HTMLAnchorElement>;
}

/** A link to anything. ⌘-click or middle click: new tab. ⇧-click: beside. Can be dragged to the pins or onto a canvas. */
export function RefLink({ to, item, how, onGo, onClick, draggable = true, ...rest }: RefLinkProps) {
  const go = useGo();
  const here = useHere();
  return (
    <a
      {...rest}
      href={refHref(to, item)}
      aria-current={here === placeRef(to) ? 'page' : undefined}
      draggable={draggable}
      onDragStart={(e) => dragRef(e, to, item)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.altKey) return;
        e.preventDefault();
        go(to, howOf(e) ?? how, { item });
        onGo?.();
      }}
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        go(to, 'tab', { item });
        onGo?.();
      }}
    />
  );
}

/** Make a new one of a kind and open it, its title ready to type. Also `canvas`, `task` and `day`. */
export function useMake() {
  const router = useRouter();
  const kinds = useKinds();
  return useCallback(
    async (kindId: string, more: Parameters<typeof createOfKind>[1] = {}, how?: How) => {
      if (kindId === 'canvas') return openCanvasDialog({ kind: 'new' });
      if (kindId === 'task') return void router.navigate({ href: '/tasks?new=1' });
      if (kindId === DAY_KIND) return void router.navigate({ href: '/today' });
      const kind = kinds.find((k) => k.id === kindId);
      // Reading is saved from somewhere, not written.
      if (kind && !kind.folder && kind.types?.length && !kind.types.includes('note')) return openCapture();
      try {
        const { item } = await createOfKind(kindId, more);
        learn([item]);
        markNew(item.id);
        if (how !== 'beside') openInNewTab();
        if (how === 'beside') openBeside(`item:${item.id}`);
        else await router.navigate({ href: refHref(`item:${item.id}`, item) });
      } catch (e) {
        toast(`Couldn’t make that: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
      }
    },
    [kinds, router],
  );
}

// ------------------------------------------------------------ what a ref is called and looks like

export interface RefInfo {
  ref: Ref;
  title: string;
  icon: string;
  color: Color;
  /** A picture that stands for it, instead of the icon. */
  cover?: string;
  item?: ItemSummary;
  kind?: Kind;
  /** It points at something that isn't there. Only true once that is known. */
  missing?: boolean;
}

/** How an item shows up in lists, tabs and links. */
export function itemInfo(item: ItemSummary, kinds: Kind[]): RefInfo {
  const kind = kindOf(item, kinds);
  return { ref: refOf(item), title: shortTitle(item.title, kind) || 'Untitled', icon: kind.icon, color: kind.color, cover: coverOf(item, kind), item, kind };
}

/** Names and faces for a list of refs, fetched together. */
export function useRefs(refs: readonly Ref[]): (ref: Ref) => RefInfo {
  const kinds = useKinds();
  const allKinds = useKindsReady();
  const now = useToday();
  const ids = useMemo(() => refs.flatMap((r) => (r.startsWith('item:') ? [r.slice('item:'.length)] : [])), [refs]);
  const { get, ready } = useSummaries(ids);
  const canvases = useQuery({ ...canvasesQuery, enabled: refs.some((r) => r.startsWith('canvas:')) });
  return (ref) => {
    const r = parseRef(ref);
    switch (r?.type) {
      case 'place':
        return { ref, title: PLACES[r.value].title, icon: PLACES[r.value].icon, color: PLACES[r.value].color };
      case 'item': {
        const item = get(r.value);
        return item ? { ...itemInfo(item, kinds), ref } : { ref, title: ready ? 'Not here any more' : '', icon: 'circle', color: 'gray', missing: ready };
      }
      case 'kind': {
        const kind = kinds.find((k) => k.id === r.value);
        return kind ? { ref, title: kind.plural, icon: kind.icon, color: kind.color, kind } : { ref, title: allKinds ? r.value : '', icon: 'circle', color: 'gray', missing: allKinds };
      }
      case 'canvas': {
        const canvas = canvases.data?.find((c) => c.slug === r.value);
        return { ref, title: canvas?.name ?? r.value, icon: 'frame', color: 'teal', missing: canvases.isSuccess && !canvas };
      }
      case 'day':
        return { ref, title: r.value === now ? 'Today' : isDay(r.value) ? dayTitle(r.value).replace(`, ${now.slice(0, 4)}`, '') : r.value, icon: 'calendar-check', color: 'pink' };
      case 'folder':
        return { ref, title: folderName(r.value), icon: 'folder', color: 'gray' };
      case 'search':
        return { ref, title: sayFind(parseFind(r.value, kinds, now)), icon: 'text-search', color: 'gray' };
      default:
        return { ref, title: ref, icon: 'circle', color: 'gray', missing: true };
    }
  };
}
export const useRef1 = (ref: Ref): RefInfo => useRefs(useMemo(() => [ref], [ref]))(ref);
