// Pure helpers for making and editing arrows: which card is under a point, which card is next
// in a direction (the C keyboard flow), the label suggestions and the direction presets.

import type { CanvasEdge, CanvasNode, CanvasSide } from '@cabinet/core/canvas';
import { isGroup, newId, nodeBox, type EdgePatch } from './doc-ops.ts';
import { facingSides, nearestSide } from './edges.ts';
import { center, containsPoint, type Box, type Point } from './geometry.ts';

/**
 * The card drawn on top at `point` (world), skipping `exclude`. Cards are above groups, and
 * later nodes above earlier ones, as on screen. Groups count over their whole frame.
 */
export function nodeAt(nodes: readonly CanvasNode[], point: Point, exclude?: string): CanvasNode | null {
  let group: CanvasNode | null = null;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.id === exclude || !containsPoint(nodeBox(n), point)) continue;
    if (!isGroup(n)) return n;
    group ??= n;
  }
  return group;
}

export type Direction = 'left' | 'right' | 'up' | 'down';

const DIRS: Record<Direction, Point> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/**
 * The card to move to from `from` when pressing an arrow key: the closest card whose centre
 * lies within 60° either side of the direction, preferring ones straight ahead. Null when
 * there is none.
 */
export function neighbourInDirection(nodes: readonly CanvasNode[], from: Box, direction: Direction, exclude: ReadonlySet<string> = new Set()): CanvasNode | null {
  const [ox, oy] = center(from);
  const [dx, dy] = DIRS[direction];
  let best: CanvasNode | null = null;
  let bestScore = Infinity;
  for (const n of nodes) {
    if (exclude.has(n.id)) continue;
    const [cx, cy] = center(nodeBox(n));
    const vx = cx - ox;
    const vy = cy - oy;
    const along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    if (across > along * Math.tan(Math.PI / 3)) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      best = n;
      bestScore = score;
    }
  }
  return best;
}

/** The card whose centre is closest to `from`'s centre. */
export function nearestNode(nodes: readonly CanvasNode[], from: Box, exclude: ReadonlySet<string> = new Set()): CanvasNode | null {
  const [ox, oy] = center(from);
  let best: CanvasNode | null = null;
  let bestDist = Infinity;
  for (const n of nodes) {
    if (exclude.has(n.id)) continue;
    const [cx, cy] = center(nodeBox(n));
    const d = Math.hypot(cx - ox, cy - oy);
    if (d < bestDist) {
      best = n;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Sides for a new arrow from `source` to `target`. The source leaves from `fromSide` (the dot
 * that was dragged) or the side facing the target; the target is entered at the side nearest
 * the pointer, or the side facing the source.
 */
export function connectSides(source: Box, target: Box, opts: { fromSide?: CanvasSide; point?: Point } = {}): [CanvasSide, CanvasSide] {
  const [facingFrom, facingTo] = facingSides(source, target);
  return [opts.fromSide ?? facingFrom, opts.point ? nearestSide(target, opts.point) : facingTo];
}

/** A new one-way arrow, stored as JSON Canvas expects. */
export function makeEdge(fromNode: string, fromSide: CanvasSide, toNode: string, toSide: CanvasSide, id = newId()): CanvasEdge {
  return { id, fromNode, fromSide, toNode, toSide, toEnd: 'arrow' };
}

/** Suggested labels after the ones already used on the canvas. */
export const DEFAULT_LABELS = ['Derives from', 'Supports', 'Contradicts', 'Example of', 'Related to'] as const;

/**
 * Label suggestions: labels used on this canvas first (most used first, then first seen), then
 * the defaults. Case-insensitive duplicates are dropped. With `query`, only labels containing it
 * are kept, unless it matches one exactly (then all are shown, with that one current).
 */
export function labelSuggestions(edges: readonly CanvasEdge[], query = '', limit = 8): string[] {
  const counts = new Map<string, { label: string; count: number; first: number }>();
  edges.forEach((e, i) => {
    const label = typeof e.label === 'string' ? e.label.trim() : '';
    if (!label) return;
    const key = label.toLowerCase();
    const seen = counts.get(key);
    if (seen) seen.count++;
    else counts.set(key, { label, count: 1, first: i });
  });
  const used = [...counts.values()].sort((a, b) => b.count - a.count || a.first - b.first).map((u) => u.label);
  const all = [...used, ...DEFAULT_LABELS.filter((d) => !counts.has(d.toLowerCase()))];
  const q = query.trim().toLowerCase();
  if (!q || all.some((l) => l.toLowerCase() === q)) return all.slice(0, limit);
  return all.filter((l) => l.toLowerCase().includes(q)).slice(0, limit);
}

/** One-way (→), both ways (↔), none (—), or one-way backwards (only from other tools). */
export type EdgeDirection = 'forward' | 'both' | 'none' | 'backward';

export function edgeDirection(edge: Pick<CanvasEdge, 'fromEnd' | 'toEnd'>): EdgeDirection {
  const from = (edge.fromEnd ?? 'none') === 'arrow';
  const to = (edge.toEnd ?? 'arrow') === 'arrow';
  if (from && to) return 'both';
  if (to) return 'forward';
  return from ? 'backward' : 'none';
}

export function directionPatch(direction: EdgeDirection): EdgePatch {
  switch (direction) {
    case 'forward':
      return { fromEnd: 'none', toEnd: 'arrow' };
    case 'both':
      return { fromEnd: 'arrow', toEnd: 'arrow' };
    case 'none':
      return { fromEnd: 'none', toEnd: 'none' };
    case 'backward':
      return { fromEnd: 'arrow', toEnd: 'none' };
  }
}
