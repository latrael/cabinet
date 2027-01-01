import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_CAMERA,
  fitCamera,
  memoryCameraStorage,
  revealBox,
  screenToWorld,
  stepScale,
  zoomAt,
  type Box,
  type Camera,
  type CameraStorage,
  type Over,
  type Point,
  type ZoomStep,
} from './camera.ts';

export type { Box, Camera, Point } from './camera.ts';

/** Project boards keep their camera for the page's lifetime (returning through history restores it). */
const boardCameras = memoryCameraStorage();

export interface CameraOptions {
  /** Where the camera is remembered. Default: in memory for this page. */
  storage?: CameraStorage;
  /** How zoom buttons and ⌘ + / − step. Default `ratio` (×1.25). */
  step?: ZoomStep;
  /** Padding around content when fitting. Default 48. */
  padding?: number;
  /** What lies over the plane, kept clear when fitting. The same object each time. */
  over?: Over;
  /** Elements that scroll themselves under the wheel instead of panning the camera. */
  scrollSelector?: string;
}

const DEFAULT_SCROLLERS = '.project-board-note-text, [data-wheel-scroll]';

/**
 * Pan and zoom for a DOM plane: wheel pan, ⌘/Ctrl wheel zoom, trackpad pinch (including
 * Safari gesture events), ⌘ 0 / + / −, and the Mac app's `cabinet:board-zoom` event.
 * `boxes` is the content in world coordinates, used by `fit` and for the first open.
 */
export function useBoardCamera(id: string, boxes: readonly Box[], opts: CameraOptions = {}) {
  const storage = opts.storage ?? boardCameras;
  const step = opts.step ?? 'ratio';
  const padding = opts.padding ?? 48;
  const { over } = opts;
  const scrollers = opts.scrollSelector ?? DEFAULT_SCROLLERS;
  const viewport = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<Camera>(() => storage.get(id) ?? DEFAULT_CAMERA);
  const firstFit = useRef(!storage.get(id));

  const fit = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    setCamera(fitCamera(boxes, el.clientWidth, el.clientHeight, padding, 1, over));
  }, [boxes, padding, over]);

  useLayoutEffect(() => {
    if (!firstFit.current) return;
    firstFit.current = false;
    fit();
  }, [fit]);
  useEffect(() => {
    storage.set(id, camera);
  }, [id, camera, storage]);

  const center = useCallback((): Point => {
    const el = viewport.current;
    return [(el?.clientWidth ?? 0) / 2, (el?.clientHeight ?? 0) / 2];
  }, []);
  const zoom = useCallback(
    (action: 'in' | 'out' | 'reset') => {
      setCamera((value) => zoomAt(value, action === 'reset' ? 1 : stepScale(value.scale, action, step), center()));
    },
    [center, step],
  );
  /** Zoom to an exact scale around a screen point (default: the viewport centre). */
  const zoomTo = useCallback((scale: number, point?: Point) => setCamera((c) => zoomAt(c, scale, point ?? center())), [center]);
  const pan = useCallback((x: number, y: number) => setCamera((c) => ({ ...c, x, y })), []);
  const world = (point: Point): Point => screenToWorld(camera, point);
  const clientToWorld = (x: number, y: number): Point => {
    const bounds = viewport.current?.getBoundingClientRect();
    return world([x - (bounds?.left ?? 0), y - (bounds?.top ?? 0)]);
  };

  const reveal = useCallback(([x, y]: Point, width: number, height: number) => {
    const el = viewport.current;
    if (!el) return;
    setCamera((c) => revealBox(c, { x, y, width, height }, el.clientWidth, el.clientHeight));
  }, []);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let previousPinch: number | null = null;
    const origin = (e: MouseEvent): Point => {
      const bounds = el.getBoundingClientRect();
      return Number.isFinite(e.clientX) ? [e.clientX - bounds.left, e.clientY - bounds.top] : center();
    };
    const wheel = (e: WheelEvent) => {
      const scroller = (e.target as Element | null)?.closest<HTMLElement>(scrollers);
      if (!e.ctrlKey && !e.metaKey && scroller && scroller.scrollHeight > scroller.clientHeight) return;
      e.preventDefault();
      if (previousPinch !== null) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) {
        const point = origin(e);
        setCamera((c) => zoomAt(c, c.scale * Math.exp(-e.deltaY * unit * 0.007), point));
      } else {
        setCamera((c) => ({ ...c, x: c.x - e.deltaX * unit, y: c.y - e.deltaY * unit }));
      }
    };
    // Safari and WKWebView expose trackpad pinch as GestureEvents.
    const gestureStart = (e: Event) => {
      e.preventDefault();
      previousPinch = 1;
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      const scale = (e as MouseEvent & { scale: number }).scale;
      if (!Number.isFinite(scale) || scale <= 0) return;
      const ratio = scale / (previousPinch ?? 1);
      previousPinch = scale;
      const point = origin(e as MouseEvent);
      setCamera((c) => zoomAt(c, c.scale * ratio, point));
    };
    const gestureEnd = (e: Event) => {
      e.preventDefault();
      previousPinch = null;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', gestureStart);
    el.addEventListener('gesturechange', gestureChange);
    el.addEventListener('gestureend', gestureEnd);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', gestureStart);
      el.removeEventListener('gesturechange', gestureChange);
      el.removeEventListener('gestureend', gestureEnd);
    };
  }, [center, scrollers]);

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      const action = e.key === '0' ? 'reset' : e.key === '-' ? 'out' : ['+', '='].includes(e.key) ? 'in' : null;
      if (!action) return;
      e.preventDefault();
      zoom(action);
    };
    const nativeZoom = (e: Event) => {
      const { detail } = e as CustomEvent;
      if (detail !== 'in' && detail !== 'out' && detail !== 'reset') return;
      e.preventDefault();
      zoom(detail);
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('cabinet:board-zoom', nativeZoom);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('cabinet:board-zoom', nativeZoom);
    };
  }, [zoom]);

  return { camera, setCamera, viewport, center, clientToWorld, fit, pan, reveal, world, zoom, zoomTo };
}
