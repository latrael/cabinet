// Issues #49 (minimap) and #50 (export): the pure maths behind both.

import { inflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import type { CanvasDocument } from '@cabinet/core/canvas';
import { visibleWorld, type Camera } from '../src/lib/camera.ts';
import {
  cubicBounds,
  defaultPaper,
  EXPORT_MARGIN,
  exportFileName,
  exportPlan,
  MAX_PAGE_PT,
  PAGE_MARGIN,
  PAPER,
  parseUnicodeRange,
  PNG_LIMITS,
  pdfPages,
  PT_PER_PX,
  rasterSize,
  tiles,
} from '../src/canvas/export-layout.ts';
import { cameraCentredOn, cameraDraggedBy, hitsView, miniToWorld, minimapTransform, viewRect, worldToMini } from '../src/canvas/minimap.ts';
import { buildPdf, deflate, pdfString, rgbaToRgb } from '../src/canvas/pdf.ts';

const W = 216;
const H = 148;

describe('minimap transform', () => {
  test('fits the cards and the view, centred, inside the padding', () => {
    const content = { x: 0, y: 0, width: 2000, height: 1000 };
    const view = { x: 100, y: 100, width: 400, height: 300 };
    const t = minimapTransform(content, view, W, H, 8);
    expect(t.scale).toBeCloseTo((W - 16) / 2000);
    // centred vertically: 1000 * scale tall
    const [x0, y0] = worldToMini(t, [0, 0]);
    const [x1, y1] = worldToMini(t, [2000, 1000]);
    expect(x0).toBeCloseTo(8);
    expect(x1).toBeCloseTo(W - 8);
    expect((y0 + y1) / 2).toBeCloseTo(H / 2);
  });

  test('a view far from the cards is still on the minimap', () => {
    const content = { x: 0, y: 0, width: 500, height: 500 };
    const view = { x: 5000, y: 3000, width: 1000, height: 600 };
    const t = minimapTransform(content, view, W, H, 8);
    for (const p of [
      [0, 0],
      [6000, 3600],
    ] as Array<[number, number]>) {
      const [x, y] = worldToMini(t, p);
      expect(x).toBeGreaterThanOrEqual(8 - 1e-6);
      expect(x).toBeLessThanOrEqual(W - 8 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(8 - 1e-6);
      expect(y).toBeLessThanOrEqual(H - 8 + 1e-6);
    }
  });

  test('an empty canvas fits just the view; mini and world round-trip', () => {
    const t = minimapTransform(null, { x: -500, y: -300, width: 1000, height: 600 }, W, H);
    const back = miniToWorld(t, worldToMini(t, [123, -45]));
    expect(back[0]).toBeCloseTo(123);
    expect(back[1]).toBeCloseTo(-45);
  });

  test('the view rectangle matches the camera', () => {
    const camera: Camera = { x: -200, y: -100, scale: 0.5 };
    const view = visibleWorld(camera, 1200, 800); // 400,200 2400x1600
    const t = minimapTransform({ x: 0, y: 0, width: 4000, height: 3000 }, view, W, H);
    const r = viewRect(t, camera, 1200, 800);
    expect(r.width).toBeCloseTo(2400 * t.scale);
    expect(r.height).toBeCloseTo(1600 * t.scale);
    const [x, y] = worldToMini(t, [400, 200]);
    expect(r.x).toBeCloseTo(x);
    expect(r.y).toBeCloseTo(y);
    expect(hitsView(r, [r.x + 1, r.y + 1])).toBe(true);
    expect(hitsView(r, [r.x - 10, r.y])).toBe(false);
  });

  test('clicking centres the view on that spot, keeping the zoom', () => {
    const camera: Camera = { x: 0, y: 0, scale: 0.8 };
    const next = cameraCentredOn(camera, [1000, 500], 1200, 800);
    expect(next.scale).toBe(0.8);
    const view = visibleWorld(next, 1200, 800);
    expect(view.x + view.width / 2).toBeCloseTo(1000);
    expect(view.y + view.height / 2).toBeCloseTo(500);
  });

  test('dragging the rectangle moves the view by the same distance on the map', () => {
    const start: Camera = { x: 50, y: -20, scale: 1.5 };
    const t = { x: 10, y: 10, scale: 0.05 };
    const next = cameraDraggedBy(start, t, 20, -10);
    const before = visibleWorld(start, 1000, 700);
    const after = visibleWorld(next, 1000, 700);
    expect(after.x - before.x).toBeCloseTo(20 / 0.05);
    expect(after.y - before.y).toBeCloseTo(-10 / 0.05);
    expect(next.scale).toBe(1.5);
  });
});

const doc = (): CanvasDocument => ({
  nodes: [
    { id: 'g', type: 'group', label: 'Lighting', x: 0, y: 100, width: 400, height: 300 },
    { id: 'a', type: 'text', text: 'A', x: 20, y: 140, width: 160, height: 100 },
    { id: 'b', type: 'text', text: 'B', x: 600, y: 140, width: 160, height: 100 },
    { id: 'c', type: 'text', text: 'C', x: 600, y: 600, width: 160, height: 100 },
  ],
  edges: [
    { id: 'ab', fromNode: 'a', toNode: 'b', label: 'Supports' },
    { id: 'bc', fromNode: 'b', toNode: 'c' },
  ],
});
const width = (l: string) => l.length * 7 + 18;

describe('export plan', () => {
  test('the whole canvas: every node and arrow, with the margin and the group tab', () => {
    const plan = exportPlan(doc(), null, width)!;
    expect(plan.nodes).toHaveLength(4);
    expect(plan.edges.map((e) => e.id)).toEqual(['ab', 'bc']);
    expect(plan.bounds.x).toBeLessThanOrEqual(-EXPORT_MARGIN);
    expect(plan.bounds.y).toBeLessThanOrEqual(100 - 22 - EXPORT_MARGIN);
    expect(plan.bounds.x + plan.bounds.width).toBeGreaterThanOrEqual(760 + EXPORT_MARGIN);
    expect(plan.bounds.y + plan.bounds.height).toBeGreaterThanOrEqual(700 + EXPORT_MARGIN);
  });

  test('a selection keeps arrows with both ends selected; a selected group brings its cards', () => {
    const plan = exportPlan(doc(), new Set(['b', 'c']), width)!;
    expect(plan.nodes.map((n) => n.id)).toEqual(['b', 'c']);
    expect(plan.edges.map((e) => e.id)).toEqual(['bc']);
    const group = exportPlan(doc(), new Set(['g']), width)!;
    expect(group.nodes.map((n) => n.id)).toEqual(['g', 'a']);
    expect(group.edges).toEqual([]);
  });

  test('nothing to export', () => {
    expect(exportPlan({ nodes: [], edges: [] }, null, width)).toBeNull();
  });

  test('a curve bulging past its cards widens the bounds', () => {
    // Both ends leave from the right side: the curve loops out past the cards.
    const d: CanvasDocument = {
      nodes: [
        { id: 'a', type: 'text', text: '', x: 0, y: 0, width: 100, height: 60 },
        { id: 'b', type: 'text', text: '', x: 0, y: 300, width: 100, height: 60 },
      ],
      edges: [{ id: 'e', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'right' }],
    };
    const plan = exportPlan(d, null, width, 0)!;
    expect(plan.bounds.x + plan.bounds.width).toBeGreaterThan(150);
  });

  test('cards stored with zero or negative sizes export at their drawn size (#54)', () => {
    const d: CanvasDocument = {
      nodes: [
        { id: 'a', type: 'text', text: '', x: 0, y: 0, width: -5, height: 0 },
        { id: 'b', type: 'file', file: 'a.md', x: 400, y: 0, width: 0, height: -10 },
      ],
      edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }],
    };
    const plan = exportPlan(d, null, width, 0)!;
    expect(plan.nodes.map((n) => [n.width, n.height])).toEqual([[120, 48], [160, 72]]);
    expect(plan.bounds).toMatchObject({ x: 0, y: 0, width: 560, height: 72 });
    expect(d.nodes[0].width).toBe(-5); // the document is untouched
  });

  test('cubicBounds finds the extrema between the ends', () => {
    const b = cubicBounds([0, 0], [100, 0], [100, 100], [0, 100]);
    expect(b.x).toBe(0);
    expect(b.width).toBeCloseTo(75); // x(t) peaks at t = 0.5: 0.75 * 100
    expect(b.height).toBeCloseTo(100);
    const line = cubicBounds([0, 0], [10, 10], [20, 20], [30, 30]);
    expect(line).toEqual({ x: 0, y: 0, width: 30, height: 30 });
  });
});

describe('tiles', () => {
  test('cover the output exactly, on whole pixels, no tile larger than the maximum', () => {
    const bounds = { x: -40, y: 60, width: 1000.5, height: 333 };
    const scale = 3;
    const list = tiles(bounds, scale, 1024);
    const W = Math.round(bounds.width * scale);
    const H = Math.round(bounds.height * scale);
    let area = 0;
    for (const t of list) {
      expect(t.px.width).toBeLessThanOrEqual(1024);
      expect(t.px.height).toBeLessThanOrEqual(1024);
      expect(Number.isInteger(t.px.x) && Number.isInteger(t.px.width)).toBe(true);
      expect(t.world.x).toBeCloseTo(bounds.x + t.px.x / scale);
      expect(t.world.width).toBeCloseTo(t.px.width / scale);
      area += t.px.width * t.px.height;
    }
    expect(area).toBe(W * H);
    expect(list).toHaveLength(Math.ceil(W / 1024) * Math.ceil(H / 1024));
  });
});

describe('raster size', () => {
  test('small exports keep the chosen scale', () => {
    expect(rasterSize({ x: 0, y: 0, width: 1200, height: 800 }, 2)).toEqual({ width: 2400, height: 1600, scale: 2, clamped: false });
  });
  test('huge exports are scaled down to the side and area limits', () => {
    const wide = rasterSize({ x: 0, y: 0, width: 40000, height: 2000 }, 2);
    expect(wide.clamped).toBe(true);
    expect(wide.width).toBeLessThanOrEqual(PNG_LIMITS.maxSide);
    const big = rasterSize({ x: 0, y: 0, width: 22000, height: 14000 }, 1);
    expect(big.clamped).toBe(true);
    expect(big.width * big.height).toBeLessThanOrEqual(PNG_LIMITS.maxArea);
    expect(big.scale).toBeCloseTo(Math.sqrt(PNG_LIMITS.maxArea / (22000 * 14000)));
  });
});

describe('PDF pages', () => {
  const bounds = { x: -40, y: -40, width: 2000, height: 1200 };

  test('one page fitted to the content at ¾ pt per pixel', () => {
    const [page, ...rest] = pdfPages(bounds, 'fit');
    expect(rest).toHaveLength(0);
    expect(page.width).toBeCloseTo(2000 * PT_PER_PX);
    expect(page.height).toBeCloseTo(1200 * PT_PER_PX);
    expect(page.region).toEqual(bounds);
    expect(page.place).toEqual({ x: 0, y: 0, width: page.width, height: page.height });
  });

  test('a fitted page never passes the 200-inch limit', () => {
    const [page] = pdfPages({ x: 0, y: 0, width: 60000, height: 10000 }, 'fit');
    expect(page.width).toBeCloseTo(MAX_PAGE_PT);
    expect(page.height).toBeCloseTo(MAX_PAGE_PT / 6);
  });

  test('tiled A4: fewest pages, landscape for a wide canvas, regions cover the content', () => {
    const pages = pdfPages(bounds, 'a4');
    const a4 = PAPER.a4;
    const landscape = pages[0].width > pages[0].height;
    expect(landscape).toBe(true);
    const cw = (a4.height - PAGE_MARGIN * 2) / PT_PER_PX;
    const ch = (a4.width - PAGE_MARGIN * 2) / PT_PER_PX;
    expect(pages).toHaveLength(Math.ceil(2000 / cw) * Math.ceil(1200 / ch));
    const area = pages.reduce((s, p) => s + p.region.width * p.region.height, 0);
    expect(area).toBeCloseTo(2000 * 1200);
    for (const p of pages) {
      // the picture sits in the top-left of the margin box, at the same ¾ pt per pixel
      expect(p.place.x).toBe(PAGE_MARGIN);
      expect(p.place.y + p.place.height).toBeCloseTo(p.height - PAGE_MARGIN);
      expect(p.place.width).toBeCloseTo(p.region.width * PT_PER_PX);
      expect(p.place.width).toBeLessThanOrEqual(p.width - PAGE_MARGIN * 2 + 1e-6);
    }
    expect(pages[0].region.x).toBe(bounds.x);
    expect(pages[0].region.y).toBe(bounds.y);
  });

  test('tiled Letter for a tall canvas stays portrait', () => {
    const pages = pdfPages({ x: 0, y: 0, width: 600, height: 3000 }, 'letter');
    expect(pages[0].width).toBe(612);
    expect(pages[0].height).toBe(792);
    expect(pages).toHaveLength(Math.ceil(3000 / ((792 - PAGE_MARGIN * 2) / PT_PER_PX)));
  });

  test('default paper: one page unless the canvas is very large', () => {
    expect(defaultPaper(bounds, 'en-GB')).toBe('fit');
    expect(defaultPaper({ x: 0, y: 0, width: 9000, height: 2000 }, 'en-GB')).toBe('a4');
    expect(defaultPaper({ x: 0, y: 0, width: 9000, height: 2000 }, 'en-US')).toBe('letter');
  });
});

describe('export details', () => {
  test('file names drop characters file systems reject', () => {
    expect(exportFileName('Main', 'png')).toBe('Main.png');
    expect(exportFileName('Room: plan / v2?', 'pdf', true)).toBe('Room plan v2 (selection).pdf');
    expect(exportFileName('...', 'png')).toBe('Canvas.png');
  });

  test('unicode ranges, with wildcards', () => {
    expect(parseUnicodeRange('U+0000-00FF, U+0131, U+02??')).toEqual([
      [0, 0xff],
      [0x131, 0x131],
      [0x200, 0x2ff],
    ]);
  });
});

describe('PDF writer', () => {
  test('pages, pictures and a cross-reference table that points at every object', async () => {
    const rgb = rgbaToRgb(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 255]));
    expect([...rgb]).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30]);
    const data = await deflate(rgb);
    expect([...inflateSync(data)]).toEqual([...rgb]);
    const page = { width: 200, height: 100, place: { x: 10, y: 20, width: 180, height: 60 }, image: { width: 2, height: 2, data, filter: 'FlateDecode' as const } };
    const bytes = buildPdf([page, page], { title: 'Rooms – plan', date: new Date(Date.UTC(2026, 11, 10, 9, 30, 0)) });
    const text = Buffer.from(bytes).toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Type /Pages /Kids [4 0 R 7 0 R] /Count 2');
    expect(text).toContain('/MediaBox [0 0 200 100]');
    expect(text).toContain('q 180 0 0 60 10 20 cm /Im0 Do Q');
    expect(text).toContain('/CreationDate (D:20261210093000Z)');
    expect(text).toContain(`/Title ${pdfString('Rooms – plan')}`);
    // startxref points at the table, and every entry points at "<id> 0 obj"
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(entries).toHaveLength(9);
    entries.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    // each picture's /Length matches its stream
    const m = /\/Length (\d+) >>\nendobj|\/Length (\d+) >>\nstream\n/.exec(text)!;
    const len = Number(m[1] ?? m[2]);
    const at = text.indexOf('stream\n', m.index) + 'stream\n'.length;
    expect(text.slice(at + len, at + len + '\nendstream'.length)).toBe('\nendstream');
  });

  test('strings: ASCII escaped, anything else as UTF-16 hex', () => {
    expect(pdfString('A (b) \\ c')).toBe('(A \\(b\\) \\\\ c)');
    expect(pdfString('é')).toBe('<FEFF00E9>');
  });
});
