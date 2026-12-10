// Pure geometry for arrows: which sides they leave and enter, and the curve between them.
// Used by the canvas edge layer and the schematic previews on the list page.

import type { CanvasSide } from '@cabinet/core/canvas';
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

/** Sides facing each other: horizontal when the boxes are further apart sideways than vertically. */
export function facingSides(from: Box, to: Box): [CanvasSide, CanvasSide] {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const gapX = Math.abs(dx) - (from.width + to.width) / 2;
  const gapY = Math.abs(dy) - (from.height + to.height) / 2;
  if (gapX > gapY) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

export interface EdgeGeometry {
  /** SVG path data for a cubic curve. */
  d: string;
  start: Point;
  end: Point;
  /** Point halfway along the curve, where a label sits. */
  mid: Point;
  fromSide: CanvasSide;
  toSide: CanvasSide;
}

/** The curve from one box to another. Missing sides are chosen so the boxes face each other. */
export function edgeGeometry(from: Box, to: Box, fromSide?: CanvasSide, toSide?: CanvasSide): EdgeGeometry {
  const [autoFrom, autoTo] = facingSides(from, to);
  const fs = fromSide ?? autoFrom;
  const ts = toSide ?? autoTo;
  const start = sideAnchor(from, fs);
  const end = sideAnchor(to, ts);
  const dist = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const k = Math.max(24, Math.min(160, dist * 0.4));
  const c1: Point = [start[0] + NORMAL[fs][0] * k, start[1] + NORMAL[fs][1] * k];
  const c2: Point = [end[0] + NORMAL[ts][0] * k, end[1] + NORMAL[ts][1] * k];
  const mid: Point = [(start[0] + 3 * c1[0] + 3 * c2[0] + end[0]) / 8, (start[1] + 3 * c1[1] + 3 * c2[1] + end[1]) / 8];
  const r = (n: number) => Math.round(n * 10) / 10;
  const d = `M${r(start[0])},${r(start[1])} C${r(c1[0])},${r(c1[1])} ${r(c2[0])},${r(c2[1])} ${r(end[0])},${r(end[1])}`;
  return { d, start, end, mid, fromSide: fs, toSide: ts };
}
