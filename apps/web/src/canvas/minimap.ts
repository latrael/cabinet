// Pure maths for the canvas minimap (#49): how the world maps into the little overview, where
// the view rectangle sits in it, and the camera a click or a drag on it asks for.

import { unionBoxes, visibleWorld, type Box, type Camera, type Point } from '../lib/camera.ts';

/** Minimap size in CSS pixels. */
export const MINIMAP_SIZE = { width: 216, height: 148 } as const;
/** Inner padding, so cards on the edge and the view rectangle's outline stay visible. */
export const MINIMAP_PAD = 8;

/** World → minimap: `mini = world * scale + (x, y)`. */
export interface MiniTransform {
  x: number;
  y: number;
  scale: number;
}

/**
 * The transform that fits `content` and the visible area `view` inside a minimap of `width` ×
 * `height`, centred, with `pad` pixels around. The view is part of the fit, so the rectangle never
 * falls off the minimap when the camera wanders away from the cards.
 */
export function minimapTransform(content: Box | null, view: Box, width: number, height: number, pad = MINIMAP_PAD): MiniTransform {
  const all = unionBoxes(content ? [content, view] : [view])!;
  const w = Math.max(1, all.width);
  const h = Math.max(1, all.height);
  const scale = Math.max(1e-6, Math.min((width - pad * 2) / w, (height - pad * 2) / h));
  return { scale, x: (width - w * scale) / 2 - all.x * scale, y: (height - h * scale) / 2 - all.y * scale };
}

export function worldToMini(t: MiniTransform, [x, y]: Point): Point {
  return [x * t.scale + t.x, y * t.scale + t.y];
}

export function miniToWorld(t: MiniTransform, [x, y]: Point): Point {
  return [(x - t.x) / t.scale, (y - t.y) / t.scale];
}

export function boxToMini(t: MiniTransform, b: Box): Box {
  return { x: b.x * t.scale + t.x, y: b.y * t.scale + t.y, width: b.width * t.scale, height: b.height * t.scale };
}

/** The view rectangle in minimap pixels for a camera and a viewport of `vw` × `vh`. */
export function viewRect(t: MiniTransform, camera: Camera, vw: number, vh: number): Box {
  return boxToMini(t, visibleWorld(camera, vw, vh));
}

/** The camera (same zoom) that puts the world point `[wx, wy]` in the middle of the viewport. */
export function cameraCentredOn(camera: Camera, [wx, wy]: Point, vw: number, vh: number): Camera {
  return { ...camera, x: vw / 2 - wx * camera.scale, y: vh / 2 - wy * camera.scale };
}

/**
 * Dragging the view rectangle by (`dx`, `dy`) minimap pixels from where it was when the drag
 * started (`start`): the world moves the other way under the viewport.
 */
export function cameraDraggedBy(start: Camera, t: MiniTransform, dx: number, dy: number): Camera {
  return { ...start, x: start.x - (dx / t.scale) * start.scale, y: start.y - (dy / t.scale) * start.scale };
}

/** Is a minimap point on the view rectangle (with a little slack for small rectangles)? */
export function hitsView(rect: Box, [x, y]: Point, slack = 3): boolean {
  return x >= rect.x - slack && x <= rect.x + rect.width + slack && y >= rect.y - slack && y <= rect.y + rect.height + slack;
}
