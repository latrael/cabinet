// Pure geometry for the canvas: snapping, hit tests, resizing and per-type sizes.

import { isKnownCanvasNode, type CanvasNode } from '@cabinet/core/canvas';
import type { Box, Point } from '../lib/camera.ts';

export type { Box, Point } from '../lib/camera.ts';
export { unionBoxes } from '../lib/camera.ts';

/** Moves and resizes snap to this grid unless Alt is held. */
export const GRID = 8;
/** Arrow keys move by this much; with Shift, by `NUDGE_BIG` (same as the project Board). */
export const NUDGE = 16;
export const NUDGE_BIG = 64;
/** ⌘D and repeated pastes offset copies by this much. */
export const DUPLICATE_OFFSET = 24;
/** Dot grid spacing in world pixels. */
export const DOT_SPACING = 22;
/** Above this many nodes, only nodes near the viewport are rendered. */
export const VIRTUALIZE_ABOVE = 300;

export function snap(value: number, grid = GRID): number {
  return Math.round(value / grid) * grid;
}

/** Normalised box between two points (for the marquee). */
export function boxFromPoints([ax, ay]: Point, [bx, by]: Point): Box {
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function contains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

export function containsPoint(box: Box, [x, y]: Point): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

export function grow(box: Box, by: number): Box {
  return { x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 };
}

export function center(box: Box): Point {
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/**
 * The delta to apply to a dragged selection so the card under the pointer (`anchor`) lands on
 * the grid. With `free` (Alt held) the raw delta is used.
 */
export function snapDelta(anchor: { x: number; y: number }, dx: number, dy: number, free = false, grid = GRID): Point {
  if (free) return [dx, dy];
  return [snap(anchor.x + dx, grid) - anchor.x, snap(anchor.y + dy, grid) - anchor.y];
}

/** Resize handles: four corners and four sides. */
export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];

export interface Size {
  width: number;
  height: number;
}

/**
 * Resize `start` by dragging `handle` by (dx, dy) world pixels. The opposite edge stays put,
 * the result never goes below `min`, and moving edges snap to the grid unless `free`.
 */
export function resizeBox(start: Box, handle: Handle, dx: number, dy: number, min: Size, free = false, grid = GRID): Box {
  const s = (v: number) => (free ? v : snap(v, grid));
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (handle.includes('w')) left = Math.min(s(left + dx), right - min.width);
  if (handle.includes('e')) right = Math.max(s(right + dx), left + min.width);
  if (handle.includes('n')) top = Math.min(s(top + dy), bottom - min.height);
  if (handle.includes('s')) bottom = Math.max(s(bottom + dy), top + min.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Smallest size a node can be resized to, by type. */
export function minSize(node: CanvasNode): Size {
  if (!isKnownCanvasNode(node)) return { width: 120, height: 48 };
  switch (node.type) {
    case 'file':
    case 'link':
      return { width: 160, height: 72 };
    case 'text':
      return node.cabinetStyle === 'plain' ? { width: 120, height: 32 } : { width: 120, height: 48 };
    case 'group':
      return { width: 120, height: 80 };
  }
}

/** Size of a newly created node. */
export const NEW_SIZE = {
  text: { width: 260, height: 140 },
  plain: { width: 320, height: 56 },
  group: { width: 480, height: 320 },
  /** A library card: note, article, PDF, video, text, quote. */
  file: { width: 250, height: 150 },
  /** An image card before its picture is measured; then its height follows the picture. */
  image: { width: 240, height: 264 },
  /** A saved link (and a bare JSON Canvas link node). */
  link: { width: 250, height: 130 },
} satisfies Record<string, Size>;

/** An image card's picture is never taller than this (world px); wider pictures keep their ratio. */
export const IMAGE_COVER_MAX = 280;
/** A saved link shows its cover only when the card is at least this tall. */
export const LINK_COVER_MIN_HEIGHT = 200;

/** Padding a new group leaves around the cards it wraps. */
export const GROUP_PADDING = 24;
