// Issue #35: the curve and midpoint maths, the nearest-side choice, and the pure helpers behind
// making and editing arrows.

import { describe, expect, test } from 'vitest';
import { parseCanvas, serializeCanvas, type CanvasDocument, type CanvasEdge, type CanvasNode } from '@cabinet/core/canvas';
import { CANVAS_COLOR_PRESETS, resolveCanvasColor } from '../src/canvas/colors.ts';
import { connectSides, DEFAULT_LABELS, directionPatch, edgeDirection, labelSuggestions, makeEdge, nearestNode, neighbourInDirection, nodeAt } from '../src/canvas/connect.ts';
import { copyFragment, instantiateFragment, updateEdges } from '../src/canvas/doc-ops.ts';
import { arrowDescriptions, arrowheadPath, bezierMidpoint, controlDistance, curvePoints, edgeGeometry, nearestSide } from '../src/canvas/edges.ts';
import { CanvasStore } from '../src/canvas/store.ts';
import { duplicateSelection, pasteFragment } from '../src/canvas/commands.ts';

// 120 × 60: a text card's smallest drawn size is 120 × 48 (see `displayBox`).
const text = (id: string, x = 0, y = 0, width = 120, height = 60): CanvasNode => ({ id, type: 'text', text: id, x, y, width, height });

describe('curve', () => {
  test('control points extend clamp(0.38 × distance, 50, 190) along each side’s normal', () => {
    expect(controlDistance([0, 0], [100, 0])).toBe(50); // 38 → 50
    expect(controlDistance([0, 0], [300, 400])).toBeCloseTo(190); // 500 × 0.38 = 190
    expect(controlDistance([0, 0], [0, 200])).toBeCloseTo(76);
    expect(controlDistance([0, 0], [1000, 0])).toBe(190);

    const a = { x: 0, y: 0, width: 100, height: 50 };
    const b = { x: 300, y: 200, width: 100, height: 50 };
    const g = edgeGeometry(a, b, 'right', 'left');
    // start (100,25), end (300,225): distance √(200² + 200²) ≈ 282.8, k ≈ 107.5
    const k = 0.38 * Math.hypot(200, 200);
    expect(g.start).toEqual([100, 25]);
    expect(g.end).toEqual([300, 225]);
    expect(g.c1[0]).toBeCloseTo(100 + k);
    expect(g.c1[1]).toBe(25);
    expect(g.c2[0]).toBeCloseTo(300 - k);
    expect(g.c2[1]).toBe(225);
    expect(g.d).toBe(`M100,25 C${Math.round((100 + k) * 10) / 10},25 ${Math.round((300 - k) * 10) / 10},225 300,225`);

    const down = edgeGeometry(a, b, 'bottom', 'top');
    expect(down.c1).toEqual([50, 50 + controlDistance([50, 50], [350, 200])]);
    expect(down.c2).toEqual([350, 200 - controlDistance([50, 50], [350, 200])]);
  });

  test('the midpoint at t = 0.5 is (P0 + 3·P1 + 3·P2 + P3) / 8', () => {
    expect(bezierMidpoint([0, 0], [0, 80], [160, 80], [160, 0])).toEqual([80, 60]);
    const g = edgeGeometry({ x: 0, y: 0, width: 100, height: 50 }, { x: 300, y: 200, width: 100, height: 50 }, 'right', 'left');
    const [x, y] = g.mid;
    expect(x).toBeCloseTo((g.start[0] + 3 * g.c1[0] + 3 * g.c2[0] + g.end[0]) / 8);
    expect(y).toBeCloseTo((g.start[1] + 3 * g.c1[1] + 3 * g.c2[1] + g.end[1]) / 8);
    // Symmetric curve: the midpoint is the centre between the ends.
    expect(x).toBeCloseTo(200);
    expect(y).toBeCloseTo(125);
  });

  test('missing sides face each other; a loose end has its second control point on the pointer', () => {
    const g = edgeGeometry({ x: 0, y: 0, width: 100, height: 50 }, { x: 0, y: 400, width: 100, height: 50 });
    expect([g.fromSide, g.toSide]).toEqual(['bottom', 'top']);
    const loose = curvePoints([0, 0], 'right', [200, 100]);
    expect(loose.c2).toEqual([200, 100]);
    expect(loose.c1[1]).toBe(0);
  });

  test('arrowheads point into the card, against the side’s normal', () => {
    expect(arrowheadPath([100, 50], 'left', 9, 4)).toBe('M100,50 L91,46 L91,54 Z');
    expect(arrowheadPath([100, 50], 'top', 9, 4)).toBe('M100,50 L104,41 L96,41 Z');
  });
});

describe('nearest side', () => {
  const box = { x: 0, y: 0, width: 200, height: 100 };
  test('inside the card, the closest edge wins', () => {
    expect(nearestSide(box, [100, 10])).toBe('top');
    expect(nearestSide(box, [100, 90])).toBe('bottom');
    expect(nearestSide(box, [10, 50])).toBe('left');
    expect(nearestSide(box, [190, 50])).toBe('right');
    expect(nearestSide(box, [20, 15])).toBe('top'); // 15 from top, 20 from left
  });
  test('outside the card, the closest edge segment wins; ties go top, right, bottom, left', () => {
    expect(nearestSide(box, [-50, 40])).toBe('left');
    expect(nearestSide(box, [260, 120])).toBe('right');
    expect(nearestSide(box, [100, 300])).toBe('bottom');
    expect(nearestSide(box, [100, 50])).toBe('top'); // centre: top and bottom tie at 50
  });
  test('a dragged connection: the source keeps its dot side, the target is entered nearest the pointer', () => {
    const a = { x: 0, y: 0, width: 100, height: 60 };
    const b = { x: 300, y: 0, width: 100, height: 60 };
    expect(connectSides(a, b)).toEqual(['right', 'left']);
    expect(connectSides(a, b, { fromSide: 'top', point: [350, 55] })).toEqual(['top', 'bottom']);
  });
});

describe('finding cards', () => {
  const nodes: CanvasNode[] = [
    { id: 'g', type: 'group', label: 'G', x: 0, y: 0, width: 600, height: 400 },
    text('a', 40, 40),
    text('b', 300, 40),
    text('c', 40, 320),
    text('d', 800, 60),
  ];
  test('nodeAt: cards above groups, later above earlier, skipping the source', () => {
    expect(nodeAt(nodes, [50, 50])?.id).toBe('a');
    expect(nodeAt(nodes, [50, 50], 'a')?.id).toBe('g');
    expect(nodeAt(nodes, [500, 300])?.id).toBe('g');
    expect(nodeAt(nodes, [700, 500])).toBeNull();
    expect(nodeAt([text('x', 0, 0), text('y', 50, 0)], [60, 10])?.id).toBe('y');
  });
  test('arrow keys move to the closest card in that direction', () => {
    const cards = nodes.filter((n) => n.type !== 'group');
    const from = { x: 40, y: 40, width: 100, height: 60 };
    expect(neighbourInDirection(cards, from, 'right', new Set(['a']))?.id).toBe('b');
    expect(neighbourInDirection(cards, from, 'down', new Set(['a']))?.id).toBe('c');
    expect(neighbourInDirection(cards, from, 'left', new Set(['a']))).toBeNull();
    expect(neighbourInDirection(cards, { x: 300, y: 40, width: 100, height: 60 }, 'right', new Set(['b']))?.id).toBe('d');
    expect(nearestNode(cards, from, new Set(['a']))?.id).toBe('b');
  });
});

describe('labels and direction', () => {
  test('suggestions: canvas labels first (most used), then the defaults, without duplicates', () => {
    const edges: CanvasEdge[] = [
      { id: '1', fromNode: 'a', toNode: 'b', label: 'Informs' },
      { id: '2', fromNode: 'a', toNode: 'b', label: 'supports' },
      { id: '3', fromNode: 'a', toNode: 'b', label: 'supports' },
      { id: '4', fromNode: 'a', toNode: 'b' },
    ];
    expect(labelSuggestions(edges)).toEqual(['supports', 'Informs', 'Derives from', 'Contradicts', 'Example of', 'Related to']);
    expect(labelSuggestions([])).toEqual([...DEFAULT_LABELS]);
    expect(labelSuggestions(edges, 'ex')).toEqual(['Example of']);
    expect(labelSuggestions(edges, 'Informs')).toHaveLength(6); // an exact match keeps the full list
  });

  test('direction maps to fromEnd / toEnd and back', () => {
    expect(edgeDirection({})).toBe('forward');
    expect(edgeDirection({ fromEnd: 'arrow' })).toBe('both');
    expect(edgeDirection({ toEnd: 'none' })).toBe('none');
    expect(edgeDirection({ fromEnd: 'arrow', toEnd: 'none' })).toBe('backward');
    for (const d of ['forward', 'both', 'none', 'backward'] as const) expect(edgeDirection(directionPatch(d))).toBe(d);
    expect(makeEdge('a', 'left', 'b', 'right', 'e1')).toEqual({ id: 'e1', fromNode: 'a', fromSide: 'left', toNode: 'b', toSide: 'right', toEnd: 'arrow' });
  });

  test('colours: presets resolve to hex, hex passes through, anything else is ignored', () => {
    expect(CANVAS_COLOR_PRESETS.map((p) => p.id)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(resolveCanvasColor('5')).toBe('var(--color-canvas-5, #1f6f78)');
    expect(resolveCanvasColor('#abc')).toBe('#abc');
    expect(resolveCanvasColor('#A3271B')).toBe('#A3271B');
    expect(resolveCanvasColor('7')).toBeUndefined();
    expect(resolveCanvasColor('red')).toBeUndefined();
    expect(resolveCanvasColor(undefined)).toBeUndefined();
  });
});

describe('rules', () => {
  const doc = (): CanvasDocument => ({
    nodes: [text('a'), text('b', 200), text('c', 400)],
    edges: [
      { id: 'e1', fromNode: 'a', toNode: 'b', label: 'Supports', obsidianExtra: { keep: 1 } },
      { id: 'e2', fromNode: 'a', toNode: 'b', label: 'Contradicts' },
      { id: 'e3', fromNode: 'b', toNode: 'c' },
    ],
  });

  test('editing an arrow keeps properties Cabinet does not use, through a save and a reload', () => {
    const next = updateEdges(doc(), { e1: { label: undefined, color: '4', fromEnd: 'arrow' } });
    const saved = serializeCanvas(next);
    const back = parseCanvas(saved).doc.edges[0];
    expect(back).toEqual({ id: 'e1', fromNode: 'a', fromEnd: 'arrow', toNode: 'b', color: '4', obsidianExtra: { keep: 1 } });
    expect(JSON.parse(saved).edges[0]).not.toHaveProperty('label');
  });

  test('several arrows between the same two cards; removing a card removes its arrows and undo restores both', () => {
    const s = new CanvasStore(doc());
    s.removeNodes('Remove 1 card', ['b']);
    expect(s.doc.edges).toEqual([]);
    s.undo();
    expect(s.doc.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(s.doc.edges.map((e) => e.label)).toEqual(['Supports', 'Contradicts', undefined]);
  });

  test('duplicating and pasting copy only the arrows with both ends in the selection', () => {
    const s = new CanvasStore(doc());
    s.select(['a', 'b']);
    expect(duplicateSelection(s)).toBe(2);
    expect(s.doc.edges).toHaveLength(5);
    const copies = s.doc.edges.slice(3);
    expect(copies.map((e) => e.label)).toEqual(['Supports', 'Contradicts']);
    expect(copies[0].obsidianExtra).toEqual({ keep: 1 });
    expect(new Set(copies.flatMap((e) => [e.fromNode, e.toNode]))).toEqual(new Set([...s.selection]));

    const frag = copyFragment(doc(), ['b', 'c']);
    expect(frag.edges.map((e) => e.id)).toEqual(['e3']);
    const t = new CanvasStore(doc());
    pasteFragment(t, frag);
    expect(t.doc.edges).toHaveLength(4);
    expect(instantiateFragment(frag, 0, 0).edges[0].id).not.toBe('e3');
  });
});

describe('arrows for screen readers', () => {
  test('each card lists its arrows with label, direction and the other card', () => {
    const names: Record<string, string> = { a: 'Rooms', b: 'Bulbs', c: 'Calm' };
    const edges: CanvasEdge[] = [
      { id: 'e1', fromNode: 'a', toNode: 'b', label: 'Supports' },
      { id: 'e2', fromNode: 'c', toNode: 'a', fromEnd: 'arrow', toEnd: 'arrow' },
      { id: 'e3', fromNode: 'b', toNode: 'c', fromEnd: 'arrow', toEnd: 'none', label: ' Informs ' },
      { id: 'e4', fromNode: 'a', toNode: 'gone' },
    ];
    const d = arrowDescriptions(edges, (id) => names[id] ?? null);
    expect(d.get('a')).toBe('2 arrows: Supports to Bulbs; with Calm.');
    expect(d.get('b')).toBe('2 arrows: Supports from Rooms; Informs from Calm.');
    expect(d.get('c')).toBe('2 arrows: with Rooms; Informs to Bulbs.');
    expect(arrowDescriptions([edges[0]], (id) => names[id]).get('b')).toBe('Arrow: Supports from Rooms.');
  });
});
