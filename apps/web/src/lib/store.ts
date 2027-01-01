import { useSyncExternalStore } from 'react';
import type { Item, ItemSummary } from '@cabinet/core/types';

/** Where a captured item should be placed after it is saved: a canvas and a point on it (world coordinates). */
export interface CapturePlacement {
  canvas: string;
  x: number;
  y: number;
}

export interface CaptureSeed {
  url?: string;
  text?: string;
  files?: File[];
  kind?: 'text' | 'quote' | 'note';
  /** Set when the capture started on a canvas (paste or drop): the saved item is placed there. */
  placement?: CapturePlacement;
}

/** The small canvas dialogs (new, rename, delete), shown by `CanvasDialogs` in the app shell. */
export type CanvasDialog =
  | { kind: 'new' }
  | { kind: 'rename'; slug: string; name: string }
  | { kind: 'delete'; slug: string; name: string; /** Go back to the list afterwards (deleting from the canvas page). */ leave?: boolean };

/** What the search opens with. */
export interface PaletteSeed {
  /** Already typed. */
  text?: string;
  /** Only this kind to begin with. */
  kind?: string;
  /** Open what is picked in a new tab, or beside the page. */
  how?: 'tab' | 'beside';
  /** Pick an item for something else (a pin, a field, a block) instead of opening it. `title` is the placeholder. */
  pick?: { title: string; onPick: (item: ItemSummary) => void };
}

export interface UiState {
  capture: CaptureSeed | null;
  palette: boolean;
  paletteMode: 'search' | 'canvases';
  paletteSeed: PaletteSeed;
  /** The project currently open, so pastes go straight into it. */
  activeProject: { id: string; title: string; sections: string[] } | null;
  toasts: Array<{ id: number; text: string; tone?: 'ok' | 'error'; action?: { label: string; run: () => void } }>;
  chatOpen: boolean;
  canvasDialog: CanvasDialog | null;
  /** The kind being edited, or `new`. */
  kindEditor: string | null;
  /** The folder on screen: new notes go in it. */
  folder: string;
}

let state: UiState = { capture: null, palette: false, paletteMode: 'search', paletteSeed: {}, activeProject: null, toasts: [], chatOpen: false, canvasDialog: null, kindEditor: null, folder: '' };
const subs = new Set<() => void>();

export function getUi() {
  return state;
}
export function setUi(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  for (const s of subs) s();
}
export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => sel(state),
  );
}

let toastId = 0;
export function toast(text: string, opts: { tone?: 'ok' | 'error'; action?: { label: string; run: () => void }; ms?: number } = {}) {
  const id = ++toastId;
  setUi((s) => ({ toasts: [...s.toasts, { id, text, tone: opts.tone, action: opts.action }] }));
  setTimeout(() => setUi((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), opts.ms ?? 4200);
}

export function openCapture(seed: CaptureSeed = {}) {
  setUi({ capture: seed, palette: false });
}

/** The search over everything (⌘K). */
export function openPalette(seed: PaletteSeed = {}) {
  setUi({ palette: true, paletteMode: 'search', paletteSeed: seed, capture: null });
}

export function openCanvasDialog(dialog: CanvasDialog) {
  setUi({ canvasDialog: dialog, palette: false });
}

/** Change a kind (its name, colour, icon, fields), or make a new one with `new`. */
export const openKindEditor = (kind: string) => setUi({ kindEditor: kind, palette: false });

// ------------------------------------------------------------ capture placement (canvas)

type PlacementProvider = (client?: { x: number; y: number }) => CapturePlacement | null;
let placementProvider: PlacementProvider | null = null;

/**
 * The open canvas registers here so a paste or drop anywhere in the app is placed on it:
 * the provider returns the point under the pointer (or the viewport centre). Returns an
 * unregister function.
 */
export function provideCapturePlacement(fn: PlacementProvider) {
  placementProvider = fn;
  return () => {
    if (placementProvider === fn) placementProvider = null;
  };
}

export function capturePlacement(client?: { x: number; y: number }): CapturePlacement | undefined {
  return placementProvider?.(client) ?? undefined;
}

type CapturedListener = (item: Item, placement: CapturePlacement) => void;
const capturedListeners = new Set<CapturedListener>();

/** Called by the capture sheet after a save that carried a placement. */
export function notifyCapturePlaced(item: Item, placement: CapturePlacement) {
  for (const fn of capturedListeners) fn(item, placement);
}

export function onCapturePlaced(fn: CapturedListener) {
  capturedListeners.add(fn);
  return () => {
    capturedListeners.delete(fn);
  };
}
