import { describe, expect, it } from 'vitest';
import { NEW_CARD_SIZE, boxesIntersect, columnBoxes, facingSides, groupAt, placeInFreeSpot, textCardSize } from '../src/canvas-place.ts';
import type { CanvasNode } from '../src/canvas.ts';

describe('canvas placement helpers', () => {
  it('stacks cards in columns of four, top to bottom then left to right, on the grid', () => {
    const boxes = columnBoxes(Array.from({ length: 6 }, () => NEW_CARD_SIZE.file), [0, 0]);
    expect(new Set(boxes.slice(0, 4).map((b) => b.x)).size).toBe(1);
    expect(boxes[4].x).toBeGreaterThan(boxes[0].x);
    expect(boxes[4].y).toBe(boxes[0].y);
    for (let i = 1; i < 4; i++) expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].y);
    for (const b of boxes) expect([Math.abs(b.x % 8), Math.abs(b.y % 8)]).toEqual([0, 0]);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesIntersect(boxes[i], boxes[j])).toBe(false);
  });

  it('sizes text cards for their text, within limits', () => {
    expect(textCardSize('Short')).toEqual(NEW_CARD_SIZE.text);
    const long = textCardSize('word '.repeat(200));
    expect(long.width).toBe(400);
    expect(long.height).toBeGreaterThan(NEW_CARD_SIZE.text.height);
    expect(textCardSize('line\n'.repeat(100)).height).toBe(480);
  });

  it('moves a whole layout to the nearest free spot, keeping its shape', () => {
    const wall = { x: -400, y: -400, width: 800, height: 800 };
    const boxes = placeInFreeSpot([wall], [NEW_CARD_SIZE.file, NEW_CARD_SIZE.text], [0, 0], 24, 'columns');
    for (const b of boxes) expect(boxesIntersect({ x: wall.x - 23, y: wall.y - 23, width: wall.width + 46, height: wall.height + 46 }, b)).toBe(false);
    expect(boxes[0].x).toBe(boxes[1].x);
    expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
  });

  it('finds the innermost group, skipping an excluded one, and facing sides', () => {
    const nodes = [
      { id: 'outer', type: 'group', x: 0, y: 0, width: 1000, height: 1000 },
      { id: 'inner', type: 'group', x: 100, y: 100, width: 300, height: 300 },
    ] as CanvasNode[];
    expect(groupAt(nodes, [200, 200])?.id).toBe('inner');
    expect(groupAt(nodes, [200, 200], 'inner')?.id).toBe('outer');
    expect(facingSides({ x: 0, y: 0, width: 100, height: 100 }, { x: 300, y: 0, width: 100, height: 100 })).toEqual(['right', 'left']);
    expect(facingSides({ x: 0, y: 300, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 })).toEqual(['top', 'bottom']);
  });
});
