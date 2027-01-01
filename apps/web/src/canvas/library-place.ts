// Where library items land when they are added from the drawer (#36). Pure: plans the new
// file nodes (and a group that has to grow to hold them) without touching the store.
//
// - Dropped: centred on the drop point, snapped; several cards form a tidy grid there.
//   A drop inside a group keeps the cards inside its frame, growing it when they do not fit,
//   so they move with the group (membership is geometric: centre inside the frame).
// - Clicked: centred on the visible middle of the canvas, moved to the nearest spot where it
//   touches no other card or group.

import type { CanvasDocument, CanvasFileNode } from '@cabinet/core/canvas';
import { cardSize, gridBoxes, groupAt, placeInFreeSpot } from '@cabinet/core/canvas-place';
import type { ItemType } from '@cabinet/core/types';
import { newId, nodeBox } from './doc-ops.ts';
import { GRID, snap, unionBoxes, type Box, type Point, type Size } from './geometry.ts';

// Card sizes, grid layout, the free-spot search and the group under a point live in core so the
// MCP `add_to_canvas` tool places cards exactly as the drawer does.
export { cardSize, freeSpot, gridBoxes, groupAt, PLACE_GAP } from '@cabinet/core/canvas-place';

export interface PlaceEntry {
  path: string;
  type: ItemType;
  /** Instead of the usual size for its type (see `newCardSize`). */
  size?: Size;
}

/** Room a group keeps around the cards dropped into it (more at the top, for its name tab). */
export const GROUP_INSET = { side: 16, top: 32, bottom: 16 };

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
  const sizes = entries.map((e) => e.size ?? cardSize(e.type));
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
    boxes = placeInFreeSpot(doc.nodes.map(nodeBox), sizes, opts.centre);
  }
  const nodes = entries.map((e, i): CanvasFileNode => ({ id: makeId(), type: 'file', file: e.path, ...boxes[i] }));
  return { nodes, group, box: unionBoxes(boxes)! };
}
