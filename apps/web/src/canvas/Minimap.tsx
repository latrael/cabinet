import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CanvasNode } from '@cabinet/core/canvas';
import { unionBoxes, visibleWorld, type Camera, type Point } from '../lib/camera.ts';
import { subscribeTheme } from '../lib/theme.ts';
import { resolveCanvasColor } from './colors.ts';
import { displayNode } from './geometry.ts';
import { cameraCentredOn, cameraDraggedBy, hitsView, miniToWorld, MINIMAP_SIZE, minimapTransform, viewRect, type MiniTransform } from './minimap.ts';
import { isBackLayer } from './nodes/index.tsx';
import './minimap-export.css';

/** What the minimap needs from the canvas page. */
export interface MinimapInput {
  /** Nodes as drawn (with a live resize). */
  nodes: readonly CanvasNode[];
  camera: Camera;
  /** Viewport size in CSS pixels. */
  viewport: { width: number; height: number };
  setCamera: (camera: Camera) => void;
}

/** The minimap is off until switched on from the zoom menu; each browser remembers the choice. */
const KEY = 'cabinet.canvas.minimap';
export function minimapRemembered(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
export function rememberMinimap(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
}

/** `var(--color-canvas-1, #a3271b)` → the token's value on `el`, else the fallback; anything else as given. */
function cssColor(styles: CSSStyleDeclaration, value: string): string {
  const m = /^var\((--[\w-]+)\s*,\s*([^)]+)\)$/.exec(value);
  if (!m) return value;
  return styles.getPropertyValue(m[1]).trim() || m[2].trim();
}

interface Drag {
  t: MiniTransform;
  start: Camera;
  from: Point;
  pointer: number;
}

/**
 * A small overview of every card with the current view drawn as a rectangle, bottom left above
 * the zoom control. Boxes only, drawn on a `<canvas>`: the card layer is cached and only redrawn
 * when the cards or the fit change, and every redraw waits for the next animation frame, so it
 * stays cheap with 5,000 cards. Drag the rectangle to pan; click elsewhere to move the view there.
 *
 * Hidden from assistive technology: keyboard and screen-reader users have Zoom to fit.
 */
export function Minimap({ nodes: given, camera, viewport, setCamera }: MinimapInput) {
  // Cards as drawn: sizes below the minimum (files from other tools) show at the minimum.
  const nodes = useMemo(() => given.map(displayNode), [given]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<{ el: HTMLCanvasElement; key: string; nodes: readonly CanvasNode[] } | null>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const pendingCamera = useRef<Camera | null>(null);
  const [theme, setTheme] = useState(0);
  /** While the rectangle is dragged the fit stays as it was, so the map does not slide under the pointer. */
  const [frozen, setFrozen] = useState<MiniTransform | null>(null);
  const { width, height } = MINIMAP_SIZE;

  const content = useMemo(() => unionBoxes(nodes), [nodes]);
  const live = minimapTransform(content, visibleWorld(camera, viewport.width, viewport.height), width, height);
  const transform = frozen ?? live;

  const latest = useRef({ nodes, camera, viewport, transform, theme });
  latest.current = { nodes, camera, viewport, transform, theme };

  useEffect(() => subscribeTheme(() => setTheme((v) => v + 1)), []);

  // Draw on the next frame with whatever is latest; several changes in one frame draw once.
  useEffect(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const el = canvas.current;
      if (!el || !el.offsetParent) return; // hidden (phones)
      draw(el, latest.current, layer);
    });
  });
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  const local = (e: ReactPointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const flushCamera = () => {
    const next = pendingCamera.current;
    pendingCamera.current = null;
    if (next) setCamera(next);
  };
  const queueCamera = (next: Camera) => {
    const first = !pendingCamera.current;
    pendingCamera.current = next;
    if (first) requestAnimationFrame(flushCamera);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || viewport.width === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const p = local(e);
    const t = live;
    let start = camera;
    // A click off the rectangle moves the view there; the drag then carries on from the new spot.
    if (!hitsView(viewRect(t, camera, viewport.width, viewport.height), p)) {
      start = cameraCentredOn(camera, miniToWorld(t, p), viewport.width, viewport.height);
      setCamera(start);
    }
    drag.current = { t, start, from: p, pointer: e.pointerId };
    setFrozen(t);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.dataset.dragging = 'true';
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const p = local(e);
    if (!d) {
      const on = hitsView(viewRect(live, camera, viewport.width, viewport.height), p);
      e.currentTarget.style.cursor = on ? 'grab' : 'pointer';
      return;
    }
    if (e.pointerId !== d.pointer) return;
    queueCamera(cameraDraggedBy(d.start, d.t, p[0] - d.from[0], p[1] - d.from[1]));
  };
  const end = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current || e.pointerId !== drag.current.pointer) return;
    flushCamera();
    drag.current = null;
    delete e.currentTarget.dataset.dragging;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setFrozen(null);
  };

  const dpr = typeof window === 'undefined' ? 1 : Math.min(3, window.devicePixelRatio || 1);
  return (
    <div className="cv-float cv-minimap" aria-hidden data-canvas-control data-testid="minimap">
      <canvas
        ref={canvas}
        width={Math.round(width * dpr)}
        height={Math.round(height * dpr)}
        style={{ width, height }}
        data-testid="minimap-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      />
    </div>
  );
}

interface DrawInput {
  nodes: readonly CanvasNode[];
  camera: Camera;
  viewport: { width: number; height: number };
  transform: MiniTransform;
  /** Bumped when the theme changes, so the cached card layer picks up the new colours. */
  theme: number;
}

function draw(el: HTMLCanvasElement, { nodes, camera, viewport, transform: t, theme }: DrawInput, layer: { current: { el: HTMLCanvasElement; key: string; nodes: readonly CanvasNode[] } | null }) {
  const ctx = el.getContext('2d');
  if (!ctx) return;
  const styles = getComputedStyle(el);
  const token = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const ratio = el.width / MINIMAP_SIZE.width;

  // The cards, cached: redrawn only when the cards, the fit or the theme change.
  const key = `${t.x.toFixed(2)},${t.y.toFixed(2)},${t.scale.toPrecision(6)},${el.width}x${el.height},${theme}`;
  if (!layer.current || layer.current.key !== key || layer.current.nodes !== nodes) {
    const off = layer.current?.el ?? document.createElement('canvas');
    off.width = el.width;
    off.height = el.height;
    const c = off.getContext('2d')!;
    c.setTransform(ratio * t.scale, 0, 0, ratio * t.scale, ratio * t.x, ratio * t.y);
    const ink = token('--color-ink', '#161616');
    const rule = token('--color-rule-strong', '#8a8478');
    const line = 1 / (ratio * t.scale);
    // Groups first, as outlines; then cards as solid boxes (at least one device pixel wide).
    c.strokeStyle = rule;
    c.lineWidth = line;
    for (const n of nodes) if (isBackLayer(n)) c.strokeRect(n.x, n.y, n.width, n.height);
    const min = line;
    c.globalAlpha = 0.34;
    c.fillStyle = ink;
    for (const n of nodes) {
      if (isBackLayer(n) || n.color) continue;
      c.fillRect(n.x, n.y, Math.max(min, n.width), Math.max(min, n.height));
    }
    c.globalAlpha = 0.75;
    for (const n of nodes) {
      if (isBackLayer(n) || !n.color) continue;
      const color = resolveCanvasColor(n.color as string);
      c.fillStyle = color ? cssColor(styles, color) : ink;
      c.fillRect(n.x, n.y, Math.max(min, n.width), Math.max(min, n.height));
    }
    c.globalAlpha = 1;
    layer.current = { el: off, key, nodes };
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, el.width, el.height);
  ctx.drawImage(layer.current.el, 0, 0);

  // The view rectangle.
  if (!viewport.width || !viewport.height) return;
  const r = viewRect(t, camera, viewport.width, viewport.height);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = token('--color-lamp-wash', '#dfe7f3');
  ctx.globalAlpha = 0.45;
  ctx.fillRect(r.x, r.y, r.width, r.height);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = token('--color-lamp', '#1d3f6e');
  ctx.lineWidth = 1.5;
  ctx.strokeRect(r.x + 0.75, r.y + 0.75, Math.max(0, r.width - 1.5), Math.max(0, r.height - 1.5));
}
