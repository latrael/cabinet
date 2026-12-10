// Pure geometry for arrows: which sides they leave and enter, and the curve between them.
// Used by the canvas edge layer, the connector and the schematic previews on the list page.

import type { CanvasEdge, CanvasSide } from '@cabinet/core/canvas';
import type { Box, Point } from './geometry.ts';

export function sideAnchor(box: Box, side: CanvasSide): Point {
  switch (side) {
    case 'top':
      return [box.x + box.width / 2, box.y];
    case 'bottom':
      return [box.x + box.width / 2, box.y + box.height];
    case 'left':
      return [box.x, box.y + box.height / 2];
    case 'right':
      return [box.x + box.width, box.y + box.height / 2];
  }
}

const NORMAL: Record<CanvasSide, Point> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

/** The outward normal of a side. */
export function sideNormal(side: CanvasSide): Point {
  return NORMAL[side];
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

/** How far each control point extends from its end along the side's normal: `clamp(0.38 × distance, 50, 190)`. */
export function controlDistance(start: Point, end: Point): number {
  const dist = Math.hypot(end[0] - start[0], end[1] - start[1]);
  return Math.max(50, Math.min(190, dist * 0.38));
}

/** Point at `t = 0.5` on a cubic Bézier: `(P0 + 3·P1 + 3·P2 + P3) / 8`. */
export function bezierMidpoint(p0: Point, p1: Point, p2: Point, p3: Point): Point {
  return [(p0[0] + 3 * p1[0] + 3 * p2[0] + p3[0]) / 8, (p0[1] + 3 * p1[1] + 3 * p2[1] + p3[1]) / 8];
}

const r = (n: number) => Math.round(n * 10) / 10;

/** SVG path data for a cubic Bézier. */
export function cubicPath(p0: Point, p1: Point, p2: Point, p3: Point): string {
  return `M${r(p0[0])},${r(p0[1])} C${r(p1[0])},${r(p1[1])} ${r(p2[0])},${r(p2[1])} ${r(p3[0])},${r(p3[1])}`;
}

export interface CurvePoints {
  start: Point;
  c1: Point;
  c2: Point;
  end: Point;
}

/**
 * Control points for a curve leaving `start` along `fromSide`'s normal and arriving at `end`
 * along `toSide`'s normal. Without `toSide` (a loose end following the pointer) the second
 * control point is the end itself.
 */
export function curvePoints(start: Point, fromSide: CanvasSide, end: Point, toSide?: CanvasSide): CurvePoints {
  const k = controlDistance(start, end);
  const c1: Point = [start[0] + NORMAL[fromSide][0] * k, start[1] + NORMAL[fromSide][1] * k];
  const c2: Point = toSide ? [end[0] + NORMAL[toSide][0] * k, end[1] + NORMAL[toSide][1] * k] : end;
  return { start, c1, c2, end };
}

export interface EdgeGeometry extends CurvePoints {
  /** SVG path data for the cubic curve. */
  d: string;
  /** Point halfway along the curve (`t = 0.5`), where a label sits. */
  mid: Point;
  fromSide: CanvasSide;
  toSide: CanvasSide;
}

/** The curve from one box to another. Missing sides are chosen so the boxes face each other. */
export function edgeGeometry(from: Box, to: Box, fromSide?: CanvasSide, toSide?: CanvasSide): EdgeGeometry {
  const [autoFrom, autoTo] = facingSides(from, to);
  const fs = fromSide ?? autoFrom;
  const ts = toSide ?? autoTo;
  const { start, c1, c2, end } = curvePoints(sideAnchor(from, fs), fs, sideAnchor(to, ts), ts);
  return { d: cubicPath(start, c1, c2, end), start, c1, c2, end, mid: bezierMidpoint(start, c1, c2, end), fromSide: fs, toSide: ts };
}

/** Distance from a point to a segment. */
function segmentDistance([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The side of `box` closest to `point`, inside or outside it. Ties go top, right, bottom, left. */
export function nearestSide(box: Box, point: Point): CanvasSide {
  const { x, y, width: w, height: h } = box;
  const sides: Array<[CanvasSide, Point, Point]> = [
    ['top', [x, y], [x + w, y]],
    ['right', [x + w, y], [x + w, y + h]],
    ['bottom', [x, y + h], [x + w, y + h]],
    ['left', [x, y], [x, y + h]],
  ];
  let best: CanvasSide = 'top';
  let bestDist = Infinity;
  for (const [side, a, b] of sides) {
    const d = segmentDistance(point, a, b);
    if (d < bestDist - 1e-9) {
      best = side;
      bestDist = d;
    }
  }
  return best;
}

/** Length of an arrowhead along the curve. */
export const ARROWHEAD = 9;

/**
 * An arrowhead with its tip at `tip`, pointing against `side`'s normal (into the card). Curves
 * always arrive along the normal, so the head is axis-aligned.
 */
export function arrowheadPath(tip: Point, side: CanvasSide, length = ARROWHEAD, halfWidth = 4.2): string {
  const [nx, ny] = NORMAL[side];
  const bx = tip[0] + nx * length;
  const by = tip[1] + ny * length;
  return `M${r(tip[0])},${r(tip[1])} L${r(bx - ny * halfWidth)},${r(by + nx * halfWidth)} L${r(bx + ny * halfWidth)},${r(by - nx * halfWidth)} Z`;
}

/** Move a point `by` pixels out along a side's normal (to stop a line short of an arrowhead's tip). */
export function offsetAlong(point: Point, side: CanvasSide, by: number): Point {
  return [point[0] + NORMAL[side][0] * by, point[1] + NORMAL[side][1] * by];
}

/**
 * Each card's arrows in words, for screen readers (the arrows themselves are drawn in SVG):
 * "2 arrows: Supports to Choosing bulb colour temperature; Informs from What makes a room calm."
 * `nameOf` gives a card's name, or null when the card is not on the canvas.
 */
export function arrowDescriptions(edges: readonly CanvasEdge[], nameOf: (id: string) => string | null): Map<string, string> {
  const parts = new Map<string, string[]>();
  const add = (id: string, text: string) => {
    const list = parts.get(id);
    if (list) list.push(text);
    else parts.set(id, [text]);
  };
  for (const e of edges) {
    const from = nameOf(e.fromNode);
    const to = nameOf(e.toNode);
    if (from === null || to === null || e.fromNode === e.toNode) continue;
    const label = typeof e.label === 'string' && e.label.trim() ? `${e.label.trim()} ` : '';
    const toArrow = (e.toEnd ?? 'arrow') === 'arrow';
    const fromArrow = (e.fromEnd ?? 'none') === 'arrow';
    const both = toArrow === fromArrow; // both ends or neither: no direction to tell
    add(e.fromNode, `${label}${both ? 'with' : toArrow ? 'to' : 'from'} ${to}`);
    add(e.toNode, `${label}${both ? 'with' : toArrow ? 'from' : 'to'} ${from}`);
  }
  const out = new Map<string, string>();
  for (const [id, list] of parts) out.set(id, `${list.length === 1 ? 'Arrow' : `${list.length} arrows`}: ${list.join('; ')}.`);
  return out;
}
