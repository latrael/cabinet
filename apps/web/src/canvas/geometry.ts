// Pure geometry for the canvas: snapping, hit tests, resizing and per-type sizes.

import { canvasDisplayBox, canvasMinSize, canvasNodeUndersized, type CanvasNode } from '@cabinet/core/canvas';
import { CANVAS_GRID, NEW_CARD_SIZE, snapToGrid } from '@cabinet/core/canvas-place';
import type { Box, Point } from '../lib/camera.ts';

export type { Box, Point } from '../lib/camera.ts';
export { unionBoxes } from '../lib/camera.ts';

// The grid, card sizes and box tests are shared with the MCP canvas tools (@cabinet/core/canvas-place).
export { snapToGrid as snap, boxesIntersect as intersects, boxContainsPoint as containsPoint, growBox as grow, boxCenter as center } from '@cabinet/core/canvas-place';

/** Moves and resizes snap to this grid unless Alt is held. */
export const GRID = CANVAS_GRID;
/** Arrow keys move by this much; with Shift, by `NUDGE_BIG` (same as the project Board). */
export const NUDGE = 16;
export const NUDGE_BIG = 64;
/** ⌘D and repeated pastes offset copies by this much. */
export const DUPLICATE_OFFSET = 24;
/** Dot grid spacing in world pixels. */
export const DOT_SPACING = 22;
/** Above this many nodes, only nodes near the viewport are rendered. */
export const VIRTUALIZE_ABOVE = 300;

/** Normalised box between two points (for the marquee). */
export function boxFromPoints([ax, ay]: Point, [bx, by]: Point): Box {
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

export function contains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/**
 * The delta to apply to a dragged selection so the card under the pointer (`anchor`) lands on
 * the grid. With `free` (Alt held) the raw delta is used.
 */
export function snapDelta(anchor: { x: number; y: number }, dx: number, dy: number, free = false, grid = GRID): Point {
  if (free) return [dx, dy];
  return [snapToGrid(anchor.x + dx, grid) - anchor.x, snapToGrid(anchor.y + dy, grid) - anchor.y];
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
  const s = (v: number) => (free ? v : snapToGrid(v, grid));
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

/** Smallest size a node can be resized to (and is drawn at), by type. */
export function minSize(node: CanvasNode): Size {
  return canvasMinSize(node);
}

/**
 * The box a node is drawn, hit-tested, connected, selected, laid out and exported with: its
 * stored geometry with the size raised to `minSize`. A file from another tool can hold a zero,
 * negative or tiny size; it stays as it is on disk until the person moves or resizes the card,
 * which writes this size. Read geometry through this (or `nodeBox`), never `node.width`.
 */
export function displayBox(node: CanvasNode): Box {
  return canvasDisplayBox(node);
}

/** The node as drawn: the same object when its stored size is fine, else a copy with `displayBox`'s size. */
export function displayNode<T extends CanvasNode>(node: T): T {
  return canvasNodeUndersized(node) ? { ...node, ...displayBox(node) } : node;
}

/**
 * Patch that writes a node's drawn size when the stored one is smaller (empty otherwise). Moves,
 * resizes and fits add it, so the file is only corrected when the person changes that card.
 */
export function sizeFix(node: CanvasNode): Partial<Size> {
  if (!canvasNodeUndersized(node)) return {};
  const { width, height } = displayBox(node);
  return { width, height };
}

/** Size of a newly created node. */
export const NEW_SIZE = NEW_CARD_SIZE;

/** An image card's picture is never taller than this (world px); wider pictures keep their ratio. */
export const IMAGE_COVER_MAX = 280;
/** A card shows its item's cover only when it is at least this tall. */
export const COVER_MIN_HEIGHT = 200;
/** Height of a new card whose item has a cover. */
export const COVER_CARD_HEIGHT = 232;

/** Padding a new group leaves around the cards it wraps. */
export const GROUP_PADDING = 24;
