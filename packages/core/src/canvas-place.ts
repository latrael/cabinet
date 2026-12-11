// Where new cards go on a canvas: card sizes, the 8px grid, grid layouts and the nearest free
// spot. Pure module (no Node imports) so the web app's library drawer and the MCP
// `add_to_canvas` tool place cards the same way.

import { canvasDisplayBox, isKnownCanvasNode, type CanvasNode, type CanvasSide } from './canvas.ts';
import type { ItemType } from './types.ts';

/** An axis-aligned box in world coordinates. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Point = [number, number];

export interface Size {
  width: number;
  height: number;
}

/** Moves, resizes and placements snap to this grid. */
export const CANVAS_GRID = 8;

export function snapToGrid(value: number, grid = CANVAS_GRID): number {
  return Math.round(value / grid) * grid;
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function boxContainsPoint(box: Box, [x, y]: Point): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

export function growBox(box: Box, by: number): Box {
  return { x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 };
}

export function boxCenter(box: Box): Point {
  return [box.x + box.width / 2, box.y + box.height / 2];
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

/** The box a node is drawn and placed around: sizes below the type minimum are raised (see `canvasDisplayBox`). */
export function nodeBox(node: CanvasNode): Box {
  return canvasDisplayBox(node);
}

export function isGroupNode(node: CanvasNode): boolean {
  return isKnownCanvasNode(node) && node.type === 'group';
}

/** Size of a newly created node. */
export const NEW_CARD_SIZE = {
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

/** Space between cards laid out together, and between a placed card and its neighbours. */
export const PLACE_GAP = 24;
/** Space kept between a placed card and a card it is joined to by an arrow, so the label has room. */
export const ARROW_GAP = 128;

/** Size of a new file card for an item (images are taller, for the picture). */
export function cardSize(type: ItemType): Size {
  return type === 'image' ? NEW_CARD_SIZE.image : NEW_CARD_SIZE.file;
}

/**
 * Size of a new text card for `text` written elsewhere (an agent): the default card, wider and
 * taller for longer text so it does not open as a scrolling sliver. Capped at 480 × 480.
 */
export function textCardSize(text: string): Size {
  const width = text.length > 280 ? 400 : NEW_CARD_SIZE.text.width;
  const charsPerLine = Math.max(1, Math.floor((width - 32) / 8));
  const lines = text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
  const height = Math.min(480, Math.max(NEW_CARD_SIZE.text.height, snapToGrid(32 + lines * 22)));
  return { width, height };
}

/** Boxes for cards laid out in a grid of near-equal rows and columns, centred on `at`, snapped. */
export function gridBoxes(sizes: readonly Size[], at: Point, gap = PLACE_GAP): Box[] {
  if (!sizes.length) return [];
  if (sizes.length === 1) {
    const [s] = sizes;
    return [{ x: snapToGrid(at[0] - s.width / 2), y: snapToGrid(at[1] - s.height / 2), width: s.width, height: s.height }];
  }
  const cols = Math.ceil(Math.sqrt(sizes.length));
  const rows = Math.ceil(sizes.length / cols);
  const cellW = Math.max(...sizes.map((s) => s.width));
  const cellH = Math.max(...sizes.map((s) => s.height));
  // Cell steps are rounded up to the grid so every card lands on it.
  const stepX = Math.ceil((cellW + gap) / CANVAS_GRID) * CANVAS_GRID;
  const stepY = Math.ceil((cellH + gap) / CANVAS_GRID) * CANVAS_GRID;
  const x0 = snapToGrid(at[0] - ((cols - 1) * stepX + cellW) / 2);
  const y0 = snapToGrid(at[1] - ((rows - 1) * stepY + cellH) / 2);
  return sizes.map((s, i) => ({ x: x0 + (i % cols) * stepX, y: y0 + Math.floor(i / cols) * stepY, width: s.width, height: s.height }));
}

/**
 * Boxes for cards stacked in columns of at most `perColumn`, filled top to bottom then left to
 * right, centred on `at`, snapped. Used for cards that arrows join to a card on their left.
 */
export function columnBoxes(sizes: readonly Size[], at: Point, gap = PLACE_GAP, perColumn = 4): Box[] {
  if (!sizes.length) return [];
  const rows = Math.min(sizes.length, perColumn);
  const cols = Math.ceil(sizes.length / perColumn);
  const cellW = Math.max(...sizes.map((s) => s.width));
  const cellH = Math.max(...sizes.map((s) => s.height));
  const stepX = Math.ceil((cellW + gap) / CANVAS_GRID) * CANVAS_GRID;
  const stepY = Math.ceil((cellH + gap) / CANVAS_GRID) * CANVAS_GRID;
  const x0 = snapToGrid(at[0] - ((cols - 1) * stepX + cellW) / 2);
  const y0 = snapToGrid(at[1] - ((rows - 1) * stepY + cellH) / 2);
  return sizes.map((s, i) => ({ x: x0 + Math.floor(i / perColumn) * stepX, y: y0 + (i % perColumn) * stepY, width: s.width, height: s.height }));
}

/**
 * The nearest snapped box of `size` around `centre` that keeps `gap` from every obstacle.
 * Searches outwards in square rings; falls back to just below everything.
 */
export function freeSpot(obstacles: readonly Box[], size: Size, centre: Point, gap = PLACE_GAP): Box {
  const start = { x: snapToGrid(centre[0] - size.width / 2), y: snapToGrid(centre[1] - size.height / 2), width: size.width, height: size.height };
  const near = growBox(start, Math.max(size.width, size.height) * 40);
  const walls = obstacles.filter((o) => boxesIntersect(near, o)).map((o) => growBox(o, gap));
  const free = (b: Box) => !walls.some((w) => boxesIntersect(w, b));
  if (free(start)) return start;
  const step = 32;
  for (let r = 1; r <= 60; r++) {
    const ring: Array<[number, number]> = [];
    for (let i = -r; i <= r; i++) ring.push([i, -r], [i, r], [-r, i], [r, i]);
    ring.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]) || b[0] - a[0] || b[1] - a[1]);
    for (const [i, j] of ring) {
      const b = { ...start, x: start.x + i * step, y: start.y + j * step };
      if (free(b)) return b;
    }
  }
  const all = unionBoxes(obstacles);
  return all ? { ...start, y: snapToGrid(all.y + all.height + gap) } : start;
}

/**
 * Lay out cards of `sizes` as a grid (or in columns) in the free spot nearest `centre`, touching
 * no obstacle. The boxes come back in the order of `sizes`.
 */
export function placeInFreeSpot(obstacles: readonly Box[], sizes: readonly Size[], centre: Point, gap = PLACE_GAP, layout: 'grid' | 'columns' = 'grid'): Box[] {
  const laid = layout === 'columns' ? columnBoxes(sizes, centre, gap) : gridBoxes(sizes, centre, gap);
  const u = unionBoxes(laid);
  if (!u) return [];
  const spot = freeSpot(obstacles, u, centre, gap);
  return laid.map((b) => ({ ...b, x: b.x + spot.x - u.x, y: b.y + spot.y - u.y }));
}

/** The innermost group whose frame contains `point` (the smallest, when groups nest). */
export function groupAt(nodes: readonly CanvasNode[], point: Point, exclude?: string): CanvasNode | null {
  let best: { node: CanvasNode; area: number } | null = null;
  for (const n of nodes) {
    const box = nodeBox(n);
    if (n.id === exclude || !isGroupNode(n) || !boxContainsPoint(box, point)) continue;
    const area = box.width * box.height;
    if (!best || area < best.area) best = { node: n, area };
  }
  return best?.node ?? null;
}

/** Sides facing each other: horizontal when the boxes are further apart sideways than vertically. */
export function facingSides(from: Box, to: Box): [CanvasSide, CanvasSide] {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const gapX = Math.abs(dx) - (from.width + to.width) / 2;
  const gapY = Math.abs(dy) - (from.height + to.height) / 2;
  if (gapX > gapY) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}
