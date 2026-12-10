// Where library items land when they are added from the drawer (#36). Pure: plans the new
// file nodes (and a group that has to grow to hold them) without touching the store.
//
// - Dropped: centred on the drop point, snapped; several cards form a tidy grid there.
//   A drop inside a group keeps the cards inside its frame, growing it when they do not fit,
//   so they move with the group (membership is geometric: centre inside the frame).
// - Clicked: centred on the visible middle of the canvas, moved to the nearest spot where it
//   touches no other card or group.

import type { CanvasDocument, CanvasFileNode, CanvasNode } from '@cabinet/core/canvas';
import type { ItemType } from '@cabinet/core/types';
import { isGroup, newId, nodeBox } from './doc-ops.ts';
import { containsPoint, GRID, grow, intersects, NEW_SIZE, snap, unionBoxes, type Box, type Point, type Size } from './geometry.ts';

export interface PlaceEntry {
  path: string;
  type: ItemType;
}

/** Space between cards laid out together, and between a clicked card and its neighbours. */
export const PLACE_GAP = 24;
/** Room a group keeps around the cards dropped into it (more at the top, for its name tab). */
export const GROUP_INSET = { side: 16, top: 32, bottom: 16 };

/** Size of a new file card for an item (images are taller, for the picture). */
export function cardSize(type: ItemType): Size {
  return type === 'image' ? NEW_SIZE.image : NEW_SIZE.file;
}

/** Boxes for cards laid out in a grid of near-equal rows and columns, centred on `at`, snapped. */
export function gridBoxes(sizes: readonly Size[], at: Point, gap = PLACE_GAP): Box[] {
  if (!sizes.length) return [];
  if (sizes.length === 1) {
    const [s] = sizes;
    return [{ x: snap(at[0] - s.width / 2), y: snap(at[1] - s.height / 2), width: s.width, height: s.height }];
  }
  const cols = Math.ceil(Math.sqrt(sizes.length));
  const rows = Math.ceil(sizes.length / cols);
  const cellW = Math.max(...sizes.map((s) => s.width));
  const cellH = Math.max(...sizes.map((s) => s.height));
  // Cell steps are rounded up to the grid so every card lands on it.
  const stepX = Math.ceil((cellW + gap) / GRID) * GRID;
  const stepY = Math.ceil((cellH + gap) / GRID) * GRID;
  const x0 = snap(at[0] - ((cols - 1) * stepX + cellW) / 2);
  const y0 = snap(at[1] - ((rows - 1) * stepY + cellH) / 2);
  return sizes.map((s, i) => ({ x: x0 + (i % cols) * stepX, y: y0 + Math.floor(i / cols) * stepY, width: s.width, height: s.height }));
}

/** The innermost group whose frame contains `point` (the smallest, when groups nest). */
export function groupAt(nodes: readonly CanvasNode[], point: Point): CanvasNode | null {
  let best: CanvasNode | null = null;
  for (const n of nodes) {
    if (!isGroup(n) || !containsPoint(nodeBox(n), point)) continue;
    if (!best || n.width * n.height < best.width * best.height) best = n;
  }
  return best;
}

/**
 * Keep `boxes` inside `group`'s frame: shift them in when they poke out, and grow the frame
 * on any side where they cannot fit. `frame` is the group's new box, or null when unchanged.
 */
export function fitIntoGroup(group: Box, boxes: readonly Box[]): { boxes: Box[]; frame: Box | null } {
  const u = unionBoxes(boxes);
  if (!u) return { boxes: [], frame: null };
  const inner = { left: group.x + GROUP_INSET.side, top: group.y + GROUP_INSET.top, right: group.x + group.width - GROUP_INSET.side, bottom: group.y + group.height - GROUP_INSET.bottom };
  // Shifts round away from zero to the grid, so the cards stay on it and stay inside.
  const toGrid = (d: number) => (d > 0 ? Math.ceil(d / GRID) * GRID : d < 0 ? Math.floor(d / GRID) * GRID : 0);
  const shift = (start: number, size: number, lo: number, hi: number) => toGrid(size > hi - lo ? 0 : start < lo ? lo - start : start + size > hi ? hi - (start + size) : 0);
  const dx = shift(u.x, u.width, inner.left, inner.right);
  const dy = shift(u.y, u.height, inner.top, inner.bottom);
  const moved = boxes.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy }));
  const m = { left: u.x + dx, top: u.y + dy, right: u.x + dx + u.width, bottom: u.y + dy + u.height };
  const left = Math.min(group.x, snap(m.left - GROUP_INSET.side));
  const top = Math.min(group.y, snap(m.top - GROUP_INSET.top));
  const right = Math.max(group.x + group.width, snap(m.right + GROUP_INSET.side));
  const bottom = Math.max(group.y + group.height, snap(m.bottom + GROUP_INSET.bottom));
  const frame = { x: left, y: top, width: right - left, height: bottom - top };
  const same = frame.x === group.x && frame.y === group.y && frame.width === group.width && frame.height === group.height;
  return { boxes: moved, frame: same ? null : frame };
}

/**
 * The nearest snapped box of `size` around `centre` that keeps `gap` from every obstacle.
 * Searches outwards in square rings; falls back to just below everything.
 */
export function freeSpot(obstacles: readonly Box[], size: Size, centre: Point, gap = PLACE_GAP): Box {
  const start = { x: snap(centre[0] - size.width / 2), y: snap(centre[1] - size.height / 2), width: size.width, height: size.height };
  const near = grow(start, Math.max(size.width, size.height) * 40);
  const walls = obstacles.filter((o) => intersects(near, o)).map((o) => grow(o, gap));
  const free = (b: Box) => !walls.some((w) => intersects(w, b));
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
  return all ? { ...start, y: snap(all.y + all.height + gap) } : start;
}

export interface PlacePlan {
  nodes: CanvasFileNode[];
  /** A group the cards were dropped into, and its new frame if it had to grow. */
  group: { id: string; label: string; frame: Box | null } | null;
  /** Union of the new cards. */
  box: Box;
}

/**
 * Plan new file cards for `entries`. With `at` (a drop) they are centred there, in a grid when
 * there are several, and kept inside a group under the drop point. Without it (a click) they
 * go to the free spot nearest `centre`.
 */
export function planPlacement(doc: CanvasDocument, entries: readonly PlaceEntry[], opts: { at?: Point; centre: Point }, makeId: () => string = newId): PlacePlan | null {
  if (!entries.length) return null;
  const sizes = entries.map((e) => cardSize(e.type));
  let boxes: Box[];
  let group: PlacePlan['group'] = null;
  if (opts.at) {
    boxes = gridBoxes(sizes, opts.at);
    const g = groupAt(doc.nodes, opts.at);
    if (g) {
      const fit = fitIntoGroup(nodeBox(g), boxes);
      boxes = fit.boxes;
      group = { id: g.id, label: typeof g.label === 'string' && g.label.trim() ? g.label : 'Group', frame: fit.frame };
    }
  } else {
    const laid = gridBoxes(sizes, opts.centre);
    const u = unionBoxes(laid)!;
    const spot = freeSpot(doc.nodes.map(nodeBox), u, opts.centre);
    boxes = laid.map((b) => ({ ...b, x: b.x + spot.x - u.x, y: b.y + spot.y - u.y }));
  }
  const nodes = entries.map((e, i): CanvasFileNode => ({ id: makeId(), type: 'file', file: e.path, ...boxes[i] }));
  return { nodes, group, box: unionBoxes(boxes)! };
}
