import { describe, expect, test } from 'vitest';
import { applyTidyPlan, tidyCanvas } from '../src/canvas-tidy.ts';
import { canvasDisplayBox, type CanvasDocument, type CanvasEdge, type CanvasNode } from '../src/canvas.ts';
import { boxesIntersect } from '../src/canvas-place.ts';

const card = (id: string, x = 0, y = 0, extra: Record<string, unknown> = {}): CanvasNode => ({ id, type: 'text', text: id, x, y, width: 250, height: 150, ...extra });
const arrow = (from: string, to: string, label?: string): CanvasEdge => ({ id: `${from}-${to}`, fromNode: from, toNode: to, ...(label ? { label } : {}) });
const tidied = (doc: CanvasDocument, vectors?: Map<string, number[]>) => applyTidyPlan(doc, tidyCanvas(doc, { vectors }));
const at = (doc: CanvasDocument, id: string) => doc.nodes.find((n) => n.id === id)!;

function noOverlaps(doc: CanvasDocument) {
  const cards = doc.nodes.filter((n) => n.type !== 'group');
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) expect(boxesIntersect(canvasDisplayBox(cards[i]), canvasDisplayBox(cards[j])), `${cards[i].id} overlaps ${cards[j].id}`).toBe(false);
}

describe('tidyCanvas', () => {
  test('a chain reads left to right on one row, with arrows from right side to left side', () => {
    const doc: CanvasDocument = { nodes: [card('c', 900, 900), card('a', -400, 300), card('b', 50, -700)], edges: [arrow('a', 'b'), arrow('b', 'c')] };
    const out = tidied(doc);
    expect(at(out, 'a').x).toBeLessThan(at(out, 'b').x);
    expect(at(out, 'b').x).toBeLessThan(at(out, 'c').x);
    expect(at(out, 'a').y).toBe(at(out, 'b').y);
    expect(at(out, 'b').y).toBe(at(out, 'c').y);
    for (const e of out.edges) expect([e.fromSide, e.toSide]).toEqual(['right', 'left']);
    noOverlaps(out);
  });

  test('a fan-out stacks the targets in one column, centred on the source', () => {
    const doc: CanvasDocument = { nodes: [card('s'), card('t1', 10, 10), card('t2', 20, 20), card('t3', 30, 30)], edges: [arrow('s', 't1'), arrow('s', 't2'), arrow('s', 't3')] };
    const out = tidied(doc);
    const xs = new Set(['t1', 't2', 't3'].map((id) => at(out, id).x));
    expect(xs.size).toBe(1);
    expect(at(out, 't2').y + 75).toBeCloseTo(at(out, 's').y + 75, -1);
    noOverlaps(out);
  });

  test('orders columns so arrows do not cross', () => {
    // a→y and b→x drawn crossed: tidy swaps them.
    const doc: CanvasDocument = { nodes: [card('a', 0, 0), card('b', 0, 300), card('x', 600, 0), card('y', 600, 300)], edges: [arrow('a', 'y'), arrow('b', 'x')] };
    const out = tidied(doc);
    const ay = at(out, 'a').y < at(out, 'b').y;
    const yx = at(out, 'y').y < at(out, 'x').y;
    expect(ay).toBe(yx);
  });

  test('cycles still lay out, with every card placed once', () => {
    const doc: CanvasDocument = { nodes: [card('a'), card('b'), card('c')], edges: [arrow('a', 'b'), arrow('b', 'c'), arrow('c', 'a')] };
    const plan = tidyCanvas(doc);
    expect(Object.keys(plan.nodes).sort()).toEqual(['a', 'b', 'c']);
    noOverlaps(applyTidyPlan(doc, plan));
  });

  test('leaves room between columns for long labels', () => {
    const short: CanvasDocument = { nodes: [card('a'), card('b')], edges: [arrow('a', 'b', 'x')] };
    const long: CanvasDocument = { nodes: [card('a'), card('b')], edges: [arrow('a', 'b', 'a much longer label on this arrow')] };
    const gap = (d: CanvasDocument) => at(d, 'b').x - (at(d, 'a').x + 250);
    expect(gap(tidied(long))).toBeGreaterThan(gap(tidied(short)));
  });

  test('without vectors, cards with no arrows are clustered by colour, away from the flows', () => {
    const doc: CanvasDocument = {
      nodes: [card('a'), card('b'), card('r1', 5000, 0, { color: '1' }), card('g1', -3000, 0, { color: '4' }), card('r2', 0, 4000, { color: '1' }), card('g2', 900, -900, { color: '4' })],
      edges: [arrow('a', 'b')],
    };
    const plan = tidyCanvas(doc);
    expect(plan.flows).toBe(1);
    expect(plan.clusters).toBe(2);
    const out = applyTidyPlan(doc, plan);
    const dist = (p: string, q: string) => Math.hypot(at(out, p).x - at(out, q).x, at(out, p).y - at(out, q).y);
    expect(dist('r1', 'r2')).toBeLessThan(dist('r1', 'g1'));
    expect(dist('g1', 'g2')).toBeLessThan(dist('g1', 'r2'));
    noOverlaps(out);
  });

  test('with vectors, a card with no arrows sits next to the card closest in meaning', () => {
    const doc: CanvasDocument = {
      nodes: [card('a'), card('b'), card('c'), card('d'), card('near-c', -2000, -2000), card('other', 3000, 3000)],
      edges: [arrow('a', 'b'), arrow('c', 'd')],
    };
    const vectors = new Map([
      ['a', [1, 0, 0]],
      ['b', [0.9, 0.2, 0]],
      ['c', [0, 1, 0]],
      ['d', [0, 0.9, 0.2]],
      ['near-c', [0.05, 1, 0]],
      ['other', [0, 0, 1]],
    ]);
    const plan = tidyCanvas(doc, { vectors });
    expect(plan.nearby).toBe(1);
    const out = applyTidyPlan(doc, plan);
    // In the column after c, in c's flow.
    expect(at(out, 'near-c').x).toBe(at(out, 'd').x);
    expect(Math.abs(at(out, 'near-c').y - at(out, 'c').y)).toBeLessThan(400);
    noOverlaps(out);
  });

  test('groups keep their cards, are laid out inside and resized to fit', () => {
    const doc: CanvasDocument = {
      nodes: [{ id: 'g', type: 'group', label: 'G', x: 1000, y: 1000, width: 1400, height: 1200 }, card('in1', 1100, 1100), card('in2', 1900, 1900), card('out', 0, 0)],
      edges: [arrow('out', 'in1'), arrow('in1', 'in2')],
    };
    const plan = tidyCanvas(doc);
    const out = applyTidyPlan(doc, plan);
    const g = canvasDisplayBox(at(out, 'g'));
    for (const id of ['in1', 'in2']) {
      const b = canvasDisplayBox(at(out, id));
      expect(b.x).toBeGreaterThanOrEqual(g.x);
      expect(b.y).toBeGreaterThanOrEqual(g.y);
      expect(b.x + b.width).toBeLessThanOrEqual(g.x + g.width);
      expect(b.y + b.height).toBeLessThanOrEqual(g.y + g.height);
    }
    expect(g.width).toBeLessThan(1400);
    expect(boxesIntersect(canvasDisplayBox(at(out, 'out')), g)).toBe(false);
    expect(at(out, 'out').x).toBeLessThan(g.x);
    noOverlaps(out);
  });

  test('is stable: tidying a tidy canvas changes nothing', () => {
    const doc: CanvasDocument = { nodes: [card('a', 300, 70), card('b', -90, 500), card('c', 10, 10), card('loose', 77, 77)], edges: [arrow('a', 'b'), arrow('a', 'c')] };
    const once = tidied(doc);
    expect(tidied(once)).toBe(once);
  });

  test('keeps the top-left corner and snaps to the grid', () => {
    const doc: CanvasDocument = { nodes: [card('a', 403, -205), card('b', 900, 100)], edges: [arrow('a', 'b')] };
    const out = tidied(doc);
    const xs = out.nodes.map((n) => n.x);
    const ys = out.nodes.map((n) => n.y);
    expect(Math.min(...xs)).toBe(400);
    expect(Math.min(...ys)).toBe(-208);
    for (const n of out.nodes) expect([n.x % 8, n.y % 8].map(Math.abs)).toEqual([0, 0]);
  });

  test('keeps unknown properties and does nothing to an empty canvas', () => {
    const doc: CanvasDocument = { nodes: [card('a', 0, 0, { obsidianThing: 1 }), card('b')], edges: [{ ...arrow('a', 'b'), knovum: true }] };
    const out = tidied(doc);
    expect(at(out, 'a').obsidianThing).toBe(1);
    expect(out.edges[0].knovum).toBe(true);
    const empty: CanvasDocument = { nodes: [], edges: [] };
    expect(tidied(empty)).toBe(empty);
  });
});
