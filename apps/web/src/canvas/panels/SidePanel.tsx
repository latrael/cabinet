// The frame both canvas side panels share: a column beside the canvas area with a resize edge
// facing it (pointer or arrow keys; the width is remembered per browser). On phones it is a
// full-screen sheet instead, like the library drawer's sheet.

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';

/** The canvas area keeps at least this much room beside the panels. */
const CANVAS_MIN = 360;

export interface PanelSize {
  key: string;
  initial: number;
  min: number;
  max: number;
}

function readWidth(size: PanelSize): number {
  try {
    const v = Number(localStorage.getItem(size.key));
    return Number.isFinite(v) && v > 0 ? clamp(v, size.min, size.max) : size.initial;
  } catch {
    return size.initial;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A remembered panel width, clamped so the canvas keeps room. */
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

interface Props {
  side: 'left' | 'right';
  open: boolean;
  label: string;
  size: PanelSize;
  width: number;
  setWidth: (w: number) => void;
  /** Other panels' widths, so the canvas keeps CANVAS_MIN. */
  othersWidth?: number;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
  panelRef?: Ref<HTMLElement>;
  testId: string;
  children: ReactNode;
}

export function SidePanel({ side, open, label, size, width, setWidth, othersWidth = 0, onKeyDown, panelRef, testId, children }: Props) {
  const drag = useRef<{ x: number; width: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const el = useRef<HTMLElement | null>(null);
  const [shell, setShell] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));

  // The shell (the page beside the sidebar) bounds the width: the canvas keeps CANVAS_MIN.
  useLayoutEffect(() => {
    const parent = el.current?.parentElement;
    if (!parent) return;
    const on = () => setShell(parent.clientWidth);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(size.min, Math.min(size.max, shell - othersWidth - CANVAS_MIN));
  const shown = clamp(width, size.min, max);

  const sign = side === 'left' ? 1 : -1;
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width: shown, id: e.pointerId };
    setDragging(true);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    setWidth(clamp(d.width + sign * (e.clientX - d.x), size.min, max));
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const onHandleKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === grow || e.key === shrink) {
      e.preventDefault();
      e.stopPropagation();
      setWidth(clamp(shown + (e.key === grow ? step : -step), size.min, max));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setWidth(e.key === 'Home' ? size.min : max);
    }
  };

  return (
    <aside
      ref={(node) => {
        el.current = node;
        if (typeof panelRef === 'function') panelRef(node);
        else if (panelRef) (panelRef as { current: HTMLElement | null }).current = node;
      }}
      className="cv-panel"
      data-side={side}
      data-dragging={dragging || undefined}
      hidden={!open}
      aria-label={label}
      style={{ width: shown }}
      data-testid={testId}
      onKeyDown={onKeyDown}
    >
      {children}
      <div
        className="cv-panel-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label.toLowerCase()}`}
        aria-valuenow={shown}
        aria-valuemin={size.min}
        aria-valuemax={max}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        data-testid={`${testId}-resize`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => setWidth(size.initial)}
        onKeyDown={onHandleKey}
      />
    </aside>
  );
}
