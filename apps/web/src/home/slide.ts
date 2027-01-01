import type { PointerEvent as ReactPointerEvent } from 'react';

export interface Slide {
  /** How far the pointer is from where it was pressed. */
  dx: number;
  dy: number;
  /** Where it is in the window. */
  x: number;
  y: number;
}

/** Less than this is a click. */
const SLOP = 4;

/** Follow the pointer from where it was pressed until it is let go. Escape gives up: `end` says whether to keep it. */
export function slide(e: ReactPointerEvent<HTMLElement>, on: { move: (s: Slide) => void; end: (kept: boolean) => void }) {
  if (e.button !== 0) return;
  const el = e.currentTarget;
  const { pointerId, clientX, clientY } = e;
  let going = false;
  const onMove = (v: PointerEvent) => {
    if (v.pointerId !== pointerId) return;
    const dx = v.clientX - clientX;
    const dy = v.clientY - clientY;
    if (!going && Math.hypot(dx, dy) < SLOP) return;
    if (!going) el.setPointerCapture(pointerId);
    going = true;
    on.move({ dx, dy, x: v.clientX, y: v.clientY });
  };
  const stop = (kept: boolean) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    if (!going) return;
    // The click that follows belongs to the drag.
    const eat = (c: MouseEvent) => {
      c.preventDefault();
      c.stopPropagation();
    };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
    on.end(kept);
  };
  const onUp = (v: PointerEvent) => v.pointerId === pointerId && stop(true);
  const onCancel = (v: PointerEvent) => v.pointerId === pointerId && stop(false);
  const onKey = (k: KeyboardEvent) => {
    if (k.key !== 'Escape') return;
    k.preventDefault();
    k.stopPropagation();
    stop(false);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}
