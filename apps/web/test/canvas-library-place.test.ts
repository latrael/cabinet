import { describe, expect, it } from 'vitest';
import type { CanvasDocument } from '@cabinet/core/canvas';
import { intersects, NEW_SIZE } from '../src/canvas/geometry.ts';
import { cardSize, fitIntoGroup, freeSpot, gridBoxes, groupAt, planPlacement, PLACE_GAP } from '../src/canvas/library-place.ts';

const ids = () => {
  let n = 0;
  return () => `n${++n}`;
};

describe('library placement', () => {
  it('centres a single card on the point, snapped to the grid', () => {
    const [b] = gridBoxes([NEW_SIZE.file], [103, 59]);
    expect(b).toEqual({ x: -24, y: -16, width: 250, height: 150 });
    expect(Math.abs(b.x % 8)).toBe(0);
  });

  it('lays several cards out in a near-square grid around the point', () => {
    const boxes = gridBoxes([NEW_SIZE.file, NEW_SIZE.file, NEW_SIZE.file, NEW_SIZE.image], [0, 0]);
    // Two columns, two rows, every card on the 8px grid, the grid centred on the point.
    expect(new Set(boxes.map((b) => b.x)).size).toBe(2);
    expect(new Set(boxes.map((b) => b.y)).size).toBe(2);
    for (const b of boxes) expect([Math.abs(b.x % 8), Math.abs(b.y % 8)]).toEqual([0, 0]);
    const left = Math.min(...boxes.map((b) => b.x));
    const right = Math.max(...boxes.map((b) => b.x + b.width));
    expect(Math.abs((left + right) / 2)).toBeLessThanOrEqual(8);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(intersects(boxes[i], boxes[j])).toBe(false);
  });

  it('picks the innermost group under a point', () => {
    const nodes = [
      { id: 'outer', type: 'group', x: 0, y: 0, width: 1000, height: 1000 },
      { id: 'inner', type: 'group', x: 100, y: 100, width: 300, height: 300 },
      { id: 'card', type: 'text', text: '', x: 150, y: 150, width: 100, height: 100 },
    ] as CanvasDocument['nodes'];
    expect(groupAt(nodes, [200, 200])?.id).toBe('inner');
    expect(groupAt(nodes, [600, 600])?.id).toBe('outer');
    expect(groupAt(nodes, [2000, 0])).toBeNull();
  });

  it('pulls a card that pokes out of a group back inside, and grows the group when it cannot fit', () => {
    const group = { x: 0, y: 0, width: 600, height: 400 };
    const inside = fitIntoGroup(group, [{ x: 504, y: 304, width: 250, height: 150 }]);
    expect(inside.frame).toBeNull();
    expect(inside.boxes[0]).toMatchObject({ x: 328, y: 232 });

    const small = { x: 0, y: 0, width: 200, height: 120 };
    const grown = fitIntoGroup(small, [{ x: 0, y: 0, width: 250, height: 150 }]);
    expect(grown.frame).not.toBeNull();
    const f = grown.frame!;
    const b = grown.boxes[0];
    expect(f.x <= b.x && f.y <= b.y && f.x + f.width >= b.x + b.width && f.y + f.height >= b.y + b.height).toBe(true);
  });

  it('finds the nearest free spot that touches no other card', () => {
    const obstacles = [{ x: -150, y: -100, width: 300, height: 200 }];
    const spot = freeSpot(obstacles, NEW_SIZE.file, [0, 0]);
    expect(intersects({ x: spot.x - PLACE_GAP + 1, y: spot.y - PLACE_GAP + 1, width: spot.width + 2 * PLACE_GAP - 2, height: spot.height + 2 * PLACE_GAP - 2 }, obstacles[0])).toBe(false);
    expect([Math.abs(spot.x % 8), Math.abs(spot.y % 8)]).toEqual([0, 0]);
    expect(freeSpot([], NEW_SIZE.file, [0, 0])).toEqual({ x: -128, y: -72, width: 250, height: 150 });
  });

  it('plans a click at the visible centre away from existing cards', () => {
    const doc: CanvasDocument = { nodes: [{ id: 'a', type: 'text', text: '', x: -200, y: -120, width: 400, height: 240 }], edges: [] };
    const plan = planPlacement(doc, [{ path: 'notes/a.md', type: 'note' }], { centre: [0, 0] }, ids())!;
    expect(plan.nodes).toHaveLength(1);
    expect(plan.nodes[0]).toMatchObject({ id: 'n1', type: 'file', file: 'notes/a.md', width: 250, height: 150 });
    expect(intersects(plan.nodes[0], doc.nodes[0])).toBe(false);
    expect(plan.group).toBeNull();
  });

  it('plans a drop on a group inside that group, so the card moves with it', () => {
    const doc: CanvasDocument = { nodes: [{ id: 'g', type: 'group', label: 'Lighting', x: 0, y: 0, width: 560, height: 320 }], edges: [] };
    const plan = planPlacement(doc, [{ path: 'sources/lamp.md', type: 'image' }, { path: 'sources/bulb.md', type: 'link' }], { at: [500, 300], centre: [0, 0] }, ids())!;
    expect(plan.group?.id).toBe('g');
    expect(plan.group?.label).toBe('Lighting');
    const frame = plan.group!.frame ?? doc.nodes[0];
    for (const n of plan.nodes) {
      const cx = n.x + n.width / 2;
      const cy = n.y + n.height / 2;
      expect(cx > frame.x && cx < frame.x + frame.width && cy > frame.y && cy < frame.y + frame.height).toBe(true);
    }
    expect(plan.nodes[0].height).toBe(cardSize('image').height);
  });

  it('gives an entry the size it asks for', () => {
    const plan = planPlacement({ nodes: [], edges: [] }, [{ path: 'notes/a.md', type: 'note', size: { width: 250, height: 232 } }], { at: [0, 0], centre: [0, 0] }, ids())!;
    expect(plan.nodes[0]).toMatchObject({ width: 250, height: 232 });
  });
});
