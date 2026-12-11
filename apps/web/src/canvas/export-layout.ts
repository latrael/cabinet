// Pure layout for canvas export (#50): what is exported, the area it covers, how that area is
// cut into tiles for rendering, the PNG size and the PDF pages. No DOM.

import { isKnownCanvasNode, type CanvasDocument, type CanvasEdge, type CanvasNode } from '@cabinet/core/canvas';
import { unionBoxes, type Box, type Point } from '../lib/camera.ts';
import { withGroupContents } from './doc-ops.ts';
import { displayNode } from './geometry.ts';
import { edgeGeometry } from './edges.ts';

/** Paper around the content, in world pixels. */
export const EXPORT_MARGIN = 40;
/** A group's name tab sticks out above its frame by about this much. */
const GROUP_TAB_RISE = 22;
/** Edge label pills are 22px tall. */
const LABEL_HEIGHT = 22;
/** Cards cast a shadow about this far; a tile draws cards this close to it. */
export const SHADOW_SLACK = 24;

export interface ExportPlan {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** The exported area in world pixels, margin included. */
  bounds: Box;
  /** Each edge's extent (curve and label), to pick the edges a tile needs. */
  edgeBoxes: Map<string, Box>;
}

/** Tight bounding box of a cubic Bézier: its ends plus the extrema where the derivative is zero. */
export function cubicBounds(p0: Point, p1: Point, p2: Point, p3: Point): Box {
  const xs = [p0[0], p3[0]];
  const ys = [p0[1], p3[1]];
  for (const [axis, out] of [
    [0, xs],
    [1, ys],
  ] as const) {
    const a = -p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis];
    const b = 2 * (p0[axis] - 2 * p1[axis] + p2[axis]);
    const c = p1[axis] - p0[axis];
    // B'(t)/3 = a t² + b t + c
    const roots: number[] = [];
    if (Math.abs(a) < 1e-9) {
      if (Math.abs(b) > 1e-9) roots.push(-c / b);
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        roots.push((-b + s) / (2 * a), (-b - s) / (2 * a));
      }
    }
    for (const t of roots) {
      if (t <= 0 || t >= 1) continue;
      const mt = 1 - t;
      out.push(mt * mt * mt * p0[axis] + 3 * mt * mt * t * p1[axis] + 3 * mt * t * t * p2[axis] + t * t * t * p3[axis]);
    }
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The area an arrow covers: its curve, and its label pill if it has one. */
export function edgeBox(edge: CanvasEdge, from: Box, to: Box, labelWidth: (label: string) => number): Box {
  const g = edgeGeometry(from, to, edge.fromSide, edge.toSide);
  const boxes = [cubicBounds(g.start, g.c1, g.c2, g.end)];
  const label = typeof edge.label === 'string' ? edge.label.trim() : '';
  if (label) {
    const w = labelWidth(label);
    boxes.push({ x: g.mid[0] - w / 2, y: g.mid[1] - LABEL_HEIGHT / 2, width: w, height: LABEL_HEIGHT });
  }
  return unionBoxes(boxes)!;
}

function nodeExtent(n: CanvasNode): Box {
  const grp = isKnownCanvasNode(n) && n.type === 'group';
  return grp ? { x: n.x, y: n.y - GROUP_TAB_RISE, width: n.width, height: n.height + GROUP_TAB_RISE } : { x: n.x, y: n.y, width: n.width, height: n.height };
}

/**
 * What to export: every node, or the selection (a selected group brings the cards inside it),
 * and the arrows whose two ends are both exported. Null when there is nothing to draw.
 */
export function exportPlan(doc: CanvasDocument, selection: ReadonlySet<string> | null, labelWidth: (label: string) => number, margin = EXPORT_MARGIN): ExportPlan | null {
  const ids = selection && selection.size ? withGroupContents(doc, selection) : null;
  // Cards as drawn: sizes below the minimum (files from other tools) export at the minimum.
  const nodes = (ids ? doc.nodes.filter((n) => ids.has(n.id)) : doc.nodes).map(displayNode);
  if (!nodes.length) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = doc.edges.filter((e) => byId.has(e.fromNode) && byId.has(e.toNode));
  const edgeBoxes = new Map<string, Box>();
  for (const e of edges) edgeBoxes.set(e.id, edgeBox(e, byId.get(e.fromNode)!, byId.get(e.toNode)!, labelWidth));
  const all = unionBoxes([...nodes.map(nodeExtent), ...edgeBoxes.values()])!;
  const bounds = { x: Math.floor(all.x - margin), y: Math.floor(all.y - margin), width: Math.ceil(all.width + margin * 2), height: Math.ceil(all.height + margin * 2) };
  return { nodes, edges, bounds, edgeBoxes };
}

export interface Tile {
  /** Where the tile goes in the output, in output pixels (whole numbers). */
  px: Box;
  /** The world area it shows. */
  world: Box;
}

/**
 * Cut `bounds` rendered at `scale` into tiles of at most `max` × `max` output pixels, row by
 * row. Tile edges fall on whole output pixels, so tiles put side by side leave no seams.
 */
export function tiles(bounds: Box, scale: number, max = 2048): Tile[] {
  const W = Math.max(1, Math.round(bounds.width * scale));
  const H = Math.max(1, Math.round(bounds.height * scale));
  const out: Tile[] = [];
  for (let y = 0; y < H; y += max) {
    for (let x = 0; x < W; x += max) {
      const w = Math.min(max, W - x);
      const h = Math.min(max, H - y);
      out.push({ px: { x, y, width: w, height: h }, world: { x: bounds.x + x / scale, y: bounds.y + y / scale, width: w / scale, height: h / scale } });
    }
  }
  return out;
}

/** Browsers refuse canvases past these; Safari is the strictest. */
export const PNG_LIMITS = { maxSide: 16384, maxArea: 64_000_000 };

export interface RasterSize {
  width: number;
  height: number;
  /** The scale actually used: the chosen one, or less if the image would be too big. */
  scale: number;
  clamped: boolean;
}

/** Output size for `bounds` at `scale`, scaled down to stay inside `limits`. */
export function rasterSize(bounds: Box, scale: number, limits = PNG_LIMITS): RasterSize {
  let s = scale;
  s = Math.min(s, limits.maxSide / bounds.width, limits.maxSide / bounds.height);
  s = Math.min(s, Math.sqrt(limits.maxArea / (bounds.width * bounds.height)));
  const clamped = s < scale - 1e-9;
  // Floor so rounding never pushes past a limit.
  const width = Math.max(1, Math.min(Math.floor(bounds.width * s), limits.maxSide));
  const height = Math.max(1, Math.min(Math.floor(bounds.height * s), limits.maxSide));
  return { width, height, scale: clamped ? s : scale, clamped };
}

// ------------------------------------------------------------ PDF pages

export type PdfPaper = 'fit' | 'a4' | 'letter';

/** One CSS pixel is ¾ of a point, so a canvas prints at the size it has on screen at 100%. */
export const PT_PER_PX = 0.75;
/** Acrobat's largest page side (200 inches). */
export const MAX_PAGE_PT = 14400;
export const PAPER: Record<Exclude<PdfPaper, 'fit'>, { width: number; height: number; name: string }> = {
  a4: { width: 595.28, height: 841.89, name: 'A4' },
  letter: { width: 612, height: 792, name: 'Letter' },
};
/** Margin on tiled pages, in points. */
export const PAGE_MARGIN = 28;
/** Largest image on one PDF page, in pixels (the page is rendered at a lower scale past this). */
export const PDF_PAGE_LIMITS = { maxSide: 12000, maxArea: 36_000_000 };

export interface PdfPageLayout {
  /** Page size in points. */
  width: number;
  height: number;
  /** World area drawn on the page. */
  region: Box;
  /** Where the picture goes on the page, in points from the bottom-left corner (PDF space). */
  place: Box;
}

/**
 * Pages for a PDF of `bounds`. `fit`: one page the size of the content (at ¾ pt per pixel, or
 * smaller if it would pass the 200-inch page limit). `a4` / `letter`: the content at that same
 * size, tiled over as few pages as possible in portrait or landscape, row by row.
 */
export function pdfPages(bounds: Box, paper: PdfPaper, margin = PAGE_MARGIN): PdfPageLayout[] {
  if (paper === 'fit') {
    const k = Math.min(PT_PER_PX, MAX_PAGE_PT / bounds.width, MAX_PAGE_PT / bounds.height);
    const width = bounds.width * k;
    const height = bounds.height * k;
    return [{ width, height, region: bounds, place: { x: 0, y: 0, width, height } }];
  }
  const sheet = PAPER[paper];
  const count = (pw: number, ph: number) => {
    const cw = (pw - margin * 2) / PT_PER_PX;
    const ch = (ph - margin * 2) / PT_PER_PX;
    return { cw, ch, cols: Math.ceil(bounds.width / cw - 1e-9), rows: Math.ceil(bounds.height / ch - 1e-9) };
  };
  const portrait = count(sheet.width, sheet.height);
  const landscape = count(sheet.height, sheet.width);
  const pN = portrait.cols * portrait.rows;
  const lN = landscape.cols * landscape.rows;
  const useLandscape = lN < pN || (lN === pN && bounds.width > bounds.height);
  const [pw, ph] = useLandscape ? [sheet.height, sheet.width] : [sheet.width, sheet.height];
  const { cw, ch, cols, rows } = useLandscape ? landscape : portrait;
  const pages: PdfPageLayout[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = bounds.x + c * cw;
      const y = bounds.y + r * ch;
      const region = { x, y, width: Math.min(cw, bounds.x + bounds.width - x), height: Math.min(ch, bounds.y + bounds.height - y) };
      const w = region.width * PT_PER_PX;
      const h = region.height * PT_PER_PX;
      pages.push({ width: pw, height: ph, region, place: { x: margin, y: ph - margin - h, width: w, height: h } });
    }
  }
  return pages;
}

/** One page for a canvas that prints at a sensible size; tiled paper past 6,000 pixels a side. */
export function defaultPaper(bounds: Box, language = typeof navigator === 'undefined' ? 'en-GB' : navigator.language): PdfPaper {
  if (bounds.width <= 6000 && bounds.height <= 6000) return 'fit';
  return /^en-(US|CA)\b|^es-(MX|US)\b/i.test(language) ? 'letter' : 'a4';
}

/** A file name for the export: the canvas name without characters file systems reject. */
export function exportFileName(name: string, format: 'png' | 'pdf', selection = false): string {
  const base =
    name
      .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .slice(0, 120) || 'Canvas';
  return `${base}${selection ? ' (selection)' : ''}.${format}`;
}

/** `U+0000-00FF, U+0131, U+02??` → ranges. */
export function parseUnicodeRange(value: string): Array<[number, number]> {
  return value
    .split(',')
    .map((s) => s.trim().replace(/^u\+/i, ''))
    .filter(Boolean)
    .map((part): [number, number] => {
      if (part.includes('?')) return [parseInt(part.replace(/\?/g, '0'), 16), parseInt(part.replace(/\?/g, 'f'), 16)];
      const [a, b] = part.split('-');
      return [parseInt(a, 16), parseInt(b ?? a, 16)];
    });
}
