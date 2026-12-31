import { useCallback, useEffect, useRef, useState } from 'react';
import { MOD } from './meta.ts';

/** A choice remembered in this browser. */
export function useRemembered(key: string, initial: () => boolean): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(() => {
    try {
      const s = localStorage.getItem(key);
      return s === null ? initial() : s === '1';
    } catch {
      return initial();
    }
  });
  return [
    v,
    (next) => {
      setV(next);
      try {
        localStorage.setItem(key, next ? '1' : '0');
      } catch {
        /* fine for this visit */
      }
    },
  ];
}

export interface PanelSize {
  /** Where the width is remembered. */
  key: string;
  initial: number;
  min: number;
  max: number;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function readWidth(size: PanelSize): number {
  try {
    const v = Number(localStorage.getItem(size.key));
    return Number.isFinite(v) && v > 0 ? clamp(v, size.min, size.max) : size.initial;
  } catch {
    return size.initial;
  }
}

/** A panel width remembered in this browser, kept between the panel's min and max. */
export function usePanelWidth(size: PanelSize) {
  const [width, setWidthState] = useState(() => readWidth(size));
  const setWidth = useCallback(
    (w: number) => {
      const next = Math.round(clamp(w, size.min, size.max));
      setWidthState(next);
      try {
        localStorage.setItem(size.key, String(next));
      } catch {
        /* storage blocked: the width lasts for this visit */
      }
    },
    [size.key, size.max, size.min],
  );
  return [width, setWidth] as const;
}

/** One move of a resize edge. */
export interface Resize {
  /** The width asked for, not yet limited. */
  width: number;
  /** The width when the drag started, or before the key was pressed. */
  from: number;
  by: 'drag' | 'key';
}

export interface FoldSize extends PanelSize {
  /** Where open or folded is remembered. */
  openKey: string;
  /** What is left of it when folded. */
  folded: number;
}

/** What a move of the edge does to a panel that folds: past halfway to folded it folds, and back out it opens. */
export function foldOrResize(size: Pick<FoldSize, 'min' | 'folded'>, open: boolean, r: Resize): { open: boolean; width?: number } {
  if (r.by === 'key') {
    // A step is too short to reach halfway, so one step past the smallest width is enough.
    if (r.width >= size.min) return { open: true, width: r.width };
    return { open: open ? false : r.width > size.folded };
  }
  if (r.width >= (size.min + size.folded) / 2) return { open: true, width: r.width };
  // The width it had before the drag is the one to come back to.
  return { open: false, width: r.from >= size.min ? r.from : undefined };
}

/** A panel that folds and resizes, both remembered in this browser. */
export function useFoldable(size: FoldSize) {
  const [open, setOpen] = useRemembered(size.openKey, () => true);
  const [width, setWidth] = usePanelWidth(size);
  return {
    open,
    setOpen,
    /** The width on screen. */
    width: open ? width : size.folded,
    resize: (r: Resize) => {
      const next = foldOrResize(size, open, r);
      if (next.open !== open) setOpen(next.open);
      if (next.width !== undefined) setWidth(next.width);
    },
    reset: () => {
      setOpen(true);
      setWidth(size.initial);
    },
  };
}

/** ⌘\ (Ctrl \ off the Mac), or ⇧⌘\ with `shift`. */
export function useFoldKey(shift: boolean, toggle: () => void) {
  const latest = useRef(toggle);
  useEffect(() => {
    latest.current = toggle;
  });
  useEffect(() => {
    const mac = MOD === '⌘';
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== '\\' && e.code !== 'Backslash') || e.shiftKey !== shift || e.altKey || e.metaKey !== mac || e.ctrlKey === mac) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) latest.current();
    };
    // Before the editor, which jumps to the matching bracket with ⇧⌘\.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [shift]);
}
