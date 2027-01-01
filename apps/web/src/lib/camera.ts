// Camera maths shared by the project Board and the canvas page. Pure: no React, no DOM.
//
// A camera maps world coordinates (where cards live) to screen coordinates inside the
// viewport element: screen = world * scale + (x, y).

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

/** An axis-aligned box in world coordinates. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Point = [number, number];

export const MIN_SCALE = 0.12;
export const MAX_SCALE = 3;
export const DEFAULT_CAMERA: Camera = { x: 0, y: 0, scale: 1 };

export function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

/** Zoom to `scale` keeping the screen point `[x, y]` fixed. */
export function zoomAt(camera: Camera, scale: number, [x, y]: Point): Camera {
  const nextScale = clampScale(scale);
  const ratio = nextScale / camera.scale;
  return { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, scale: nextScale };
}

export function screenToWorld(camera: Camera, [x, y]: Point): Point {
  return [(x - camera.x) / camera.scale, (y - camera.y) / camera.scale];
}

export function worldToScreen(camera: Camera, [x, y]: Point): Point {
  return [x * camera.scale + camera.x, y * camera.scale + camera.y];
}

/** The smallest box holding every box, or null for none. */
export function unionBoxes(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** What lies over a plane at its top and bottom, in pixels. */
export interface Over {
  top: number;
  bottom: number;
}
const NOTHING_OVER: Over = { top: 0, bottom: 0 };

/**
 * Camera that shows every box inside a viewport of `width` × `height` with `padding` around,
 * never zooming in past `maxScale`. `over` is what lies on top of the plane at its top and bottom,
 * in pixels. With no boxes, 100% centred on the world origin.
 */
export function fitCamera(boxes: readonly Box[], width: number, height: number, padding = 48, maxScale = 1, over: Over = NOTHING_OVER): Camera {
  const all = unionBoxes(boxes);
  if (!all) return { x: width / 2, y: height / 2, scale: 1 };
  const tall = Math.max(1, height - over.top - over.bottom);
  const w = Math.max(1, all.width);
  const h = Math.max(1, all.height);
  const scale = Math.max(MIN_SCALE, Math.min(maxScale, (width - padding * 2) / w, (tall - padding * 2) / h));
  return { x: (width - w * scale) / 2 - all.x * scale, y: over.top + (tall - h * scale) / 2 - all.y * scale, scale };
}

/** How the zoom buttons and ⌘ + / − step: the Board multiplies by 1.25, the canvas moves to the next 25%. */
export type ZoomStep = 'ratio' | 'quarter';

/**
 * Next zoom level from `scale`. `quarter` steps to the next multiple of 25% (85% → 100% or 75%),
 * with 12% as the floor below 25%.
 */
export function stepScale(scale: number, direction: 'in' | 'out', step: ZoomStep = 'ratio'): number {
  if (step === 'ratio') return clampScale(scale * (direction === 'in' ? 1.25 : 0.8));
  const pct = Math.round(scale * 1000) / 10; // avoid 0.85 * 100 = 84.999…
  let next: number;
  if (direction === 'in') next = pct < 25 ? 25 : (Math.floor(pct / 25) + 1) * 25;
  else next = pct <= 25 ? MIN_SCALE * 100 : (Math.ceil(pct / 25) - 1) * 25;
  return clampScale(next / 100);
}

/** Pan so a box is inside the viewport with `pad` pixels around, or return the camera unchanged. */
export function revealBox(camera: Camera, box: Box, width: number, height: number, pad = 14): Camera {
  const left = camera.x + box.x * camera.scale;
  const top = camera.y + box.y * camera.scale;
  const right = left + box.width * camera.scale;
  const bottom = top + box.height * camera.scale;
  const dx = left < pad ? pad - left : Math.min(0, width - pad - right);
  const dy = top < pad ? pad - top : Math.min(0, height - pad - bottom);
  return dx || dy ? { ...camera, x: camera.x + dx, y: camera.y + dy } : camera;
}

/** The world rectangle visible through a viewport of `width` × `height`. */
export function visibleWorld(camera: Camera, width: number, height: number): Box {
  return { x: -camera.x / camera.scale, y: -camera.y / camera.scale, width: width / camera.scale, height: height / camera.scale };
}

function isCamera(v: unknown): v is Camera {
  const c = v as Camera;
  return !!c && [c.x, c.y, c.scale].every((n) => typeof n === 'number' && Number.isFinite(n)) && c.scale > 0;
}

/** Where cameras are kept. `memory` lasts for the page; `local` survives reloads (canvases). */
export interface CameraStorage {
  get(id: string): Camera | undefined;
  set(id: string, camera: Camera): void;
}

const LIMIT = 40;

export function memoryCameraStorage(): CameraStorage {
  const cameras = new Map<string, Camera>();
  return {
    get: (id) => cameras.get(id),
    set(id, camera) {
      cameras.delete(id);
      cameras.set(id, camera);
      if (cameras.size > LIMIT) cameras.delete(cameras.keys().next().value!);
    },
  };
}

/**
 * Cameras in `localStorage` under `prefix + id`, with an index so only the 40 most recently
 * used are kept. Storage errors (private windows, quota) are ignored.
 */
export function localCameraStorage(prefix: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): CameraStorage {
  const indexKey = prefix + '#index';
  const readIndex = (): string[] => {
    try {
      const v = JSON.parse(storage?.getItem(indexKey) ?? '[]');
      return Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    get(id) {
      try {
        const v = JSON.parse(storage?.getItem(prefix + id) ?? 'null');
        return isCamera(v) ? { x: v.x, y: v.y, scale: clampScale(v.scale) } : undefined;
      } catch {
        return undefined;
      }
    },
    set(id, camera) {
      try {
        const index = readIndex().filter((k) => k !== id);
        index.push(id);
        while (index.length > LIMIT) storage?.removeItem(prefix + index.shift()!);
        storage?.setItem(prefix + id, JSON.stringify({ x: Math.round(camera.x * 10) / 10, y: Math.round(camera.y * 10) / 10, scale: camera.scale }));
        storage?.setItem(indexKey, JSON.stringify(index));
      } catch {
        /* storage blocked or full: the camera lasts for this visit only */
      }
    },
  };
}
