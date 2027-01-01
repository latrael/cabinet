import { describe, expect, test } from 'vitest';
import {
  clampScale,
  fitCamera,
  localCameraStorage,
  MAX_SCALE,
  MIN_SCALE,
  revealBox,
  screenToWorld,
  stepScale,
  unionBoxes,
  visibleWorld,
  worldToScreen,
  zoomAt,
} from '../src/lib/camera.ts';
import { boxFromPoints, contains, displayBox, displayNode, intersects, minSize, resizeBox, sizeFix, snap, snapDelta } from '../src/canvas/geometry.ts';
import { moveNodes, nodeBox } from '../src/canvas/doc-ops.ts';
import { edgeGeometry, facingSides } from '../src/canvas/edges.ts';

describe('camera transform', () => {
  test('screen and world coordinates round-trip', () => {
    const cam = { x: 120, y: -40, scale: 0.85 };
    const world = screenToWorld(cam, [300, 200]);
    expect(world[0]).toBeCloseTo((300 - 120) / 0.85);
    expect(world[1]).toBeCloseTo((200 + 40) / 0.85);
    const back = worldToScreen(cam, world);
    expect(back[0]).toBeCloseTo(300);
    expect(back[1]).toBeCloseTo(200);
  });

  test('zoomAt keeps the point under the cursor fixed and clamps the scale', () => {
    const cam = { x: 10, y: 20, scale: 1 };
    const before = screenToWorld(cam, [400, 300]);
    const next = zoomAt(cam, 2, [400, 300]);
    const after = screenToWorld(next, [400, 300]);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
    expect(zoomAt(cam, 99, [0, 0]).scale).toBe(MAX_SCALE);
    expect(zoomAt(cam, 0.001, [0, 0]).scale).toBe(MIN_SCALE);
    expect(clampScale(0.5)).toBe(0.5);
  });

  test('fit shows every box with padding and an empty canvas is 100% on the origin', () => {
    expect(fitCamera([], 1000, 800)).toEqual({ x: 500, y: 400, scale: 1 });
    const cam = fitCamera([{ x: 0, y: 0, width: 2000, height: 1000 }], 1000, 800, 48);
    expect(cam.scale).toBeCloseTo((1000 - 96) / 2000);
    const [left] = worldToScreen(cam, [0, 0]);
    const [right] = worldToScreen(cam, [2000, 0]);
    expect(left).toBeCloseTo(48);
    expect(right).toBeCloseTo(952);
    // what lies over the top and bottom stays clear of the content
    const under = fitCamera([{ x: 0, y: 0, width: 1000, height: 2000 }], 1000, 800, 48, 1, { top: 40, bottom: 20 });
    expect(worldToScreen(under, [0, 0])[1]).toBeCloseTo(88);
    expect(worldToScreen(under, [0, 2000])[1]).toBeCloseTo(732);
    // small content is not blown up past 100%
    expect(fitCamera([{ x: 10, y: 10, width: 50, height: 50 }], 1000, 800).scale).toBe(1);
  });

  test('zoom steps: board multiplies, canvas moves to the next 25%', () => {
    expect(stepScale(1, 'in')).toBeCloseTo(1.25);
    expect(stepScale(1, 'out')).toBeCloseTo(0.8);
    expect(stepScale(0.85, 'in', 'quarter')).toBe(1);
    expect(stepScale(0.85, 'out', 'quarter')).toBe(0.75);
    expect(stepScale(1, 'in', 'quarter')).toBe(1.25);
    expect(stepScale(0.25, 'out', 'quarter')).toBe(MIN_SCALE);
    expect(stepScale(MIN_SCALE, 'in', 'quarter')).toBe(0.25);
    expect(stepScale(3, 'in', 'quarter')).toBe(3);
    expect(stepScale(0.5, 'out', 'quarter')).toBe(0.25);
  });

  test('reveal pans only as far as needed', () => {
    const cam = { x: 0, y: 0, scale: 1 };
    expect(revealBox(cam, { x: 20, y: 20, width: 100, height: 100 }, 800, 600)).toBe(cam);
    expect(revealBox(cam, { x: 900, y: 20, width: 100, height: 100 }, 800, 600).x).toBe(800 - 14 - 1000);
  });

  test('visible world rectangle', () => {
    expect(visibleWorld({ x: -100, y: -50, scale: 2 }, 800, 600)).toEqual({ x: 50, y: 25, width: 400, height: 300 });
  });

  test('local camera storage keeps the 40 most recent and survives junk', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const cams = localCameraStorage('cam:', storage);
    expect(cams.get('main')).toBeUndefined();
    cams.set('main', { x: 1, y: 2, scale: 0.5 });
    expect(cams.get('main')).toEqual({ x: 1, y: 2, scale: 0.5 });
    for (let i = 0; i < 45; i++) cams.set('c' + i, { x: i, y: 0, scale: 1 });
    expect(cams.get('main')).toBeUndefined();
    expect(cams.get('c44')).toEqual({ x: 44, y: 0, scale: 1 });
    data.set('cam:bad', '{"x":"no"}');
    expect(cams.get('bad')).toBeUndefined();
  });
});

describe('snapping and boxes', () => {
  test('snap rounds to the 8px grid', () => {
    expect(snap(0)).toBe(0);
    expect(snap(3)).toBe(0);
    expect(snap(4)).toBe(8);
    expect(snap(-5)).toBe(-8);
    expect(snap(37, 16)).toBe(32);
  });

  test('snapDelta lands the anchor card on the grid unless Alt is held', () => {
    expect(snapDelta({ x: 13, y: 7 }, 10, 10)).toEqual([11, 9]); // 24, 16
    expect(snapDelta({ x: 13, y: 7 }, 10, 10, true)).toEqual([10, 10]);
  });

  test('marquee box, intersection and containment', () => {
    expect(boxFromPoints([50, 60], [10, 20])).toEqual({ x: 10, y: 20, width: 40, height: 40 });
    const a = { x: 0, y: 0, width: 100, height: 100 };
    expect(intersects(a, { x: 99, y: 99, width: 10, height: 10 })).toBe(true);
    expect(intersects(a, { x: 100, y: 0, width: 10, height: 10 })).toBe(false);
    expect(contains(a, { x: 10, y: 10, width: 20, height: 20 })).toBe(true);
    expect(contains(a, { x: 90, y: 10, width: 20, height: 20 })).toBe(false);
    expect(unionBoxes([a, { x: 200, y: -10, width: 10, height: 10 }])).toEqual({ x: 0, y: -10, width: 210, height: 110 });
  });

  test('resize keeps the opposite edge, snaps and respects the minimum', () => {
    const start = { x: 100, y: 100, width: 200, height: 100 };
    const min = { width: 120, height: 48 };
    expect(resizeBox(start, 'se', 37, 21, min)).toEqual({ x: 100, y: 100, width: 236, height: 124 });
    expect(resizeBox(start, 'se', 37, 21, min, true)).toEqual({ x: 100, y: 100, width: 237, height: 121 });
    expect(resizeBox(start, 'nw', -20, -20, min)).toEqual({ x: 80, y: 80, width: 220, height: 120 });
    expect(resizeBox(start, 'w', 500, 0, min)).toEqual({ x: 180, y: 100, width: 120, height: 100 });
    expect(resizeBox(start, 'n', 0, 500, min)).toEqual({ x: 100, y: 152, width: 200, height: 48 });
    expect(resizeBox(start, 'e', -500, 0, min).width).toBe(120);
  });

  test('minimum sizes depend on the node type', () => {
    const base = { id: 'a', x: 0, y: 0, width: 10, height: 10 };
    expect(minSize({ ...base, type: 'file', file: 'a.md' })).toEqual({ width: 160, height: 72 });
    expect(minSize({ ...base, type: 'text', text: '', cabinetStyle: 'plain' })).toEqual({ width: 120, height: 32 });
    expect(minSize({ ...base, type: 'group' })).toEqual({ width: 120, height: 80 });
    expect(minSize({ ...base, type: 'whiteboard' })).toEqual({ width: 120, height: 48 });
  });

  test('display box: zero, negative and tiny sizes are drawn at the minimum (#54)', () => {
    const bad = { id: 'a', type: 'text', text: 'x', x: 10, y: 20, width: -5, height: 0 } as const;
    const ok = { id: 'b', type: 'file', file: 'a.md', x: 0, y: 0, width: 250, height: 150 } as const;
    expect(displayBox(bad)).toEqual({ x: 10, y: 20, width: 120, height: 48 });
    expect(nodeBox(bad)).toEqual(displayBox(bad));
    expect(displayBox({ ...ok, height: 10 })).toEqual({ x: 0, y: 0, width: 250, height: 72 });
    expect(displayBox(ok)).toEqual({ x: 0, y: 0, width: 250, height: 150 });
    // A well-sized node is drawn as the same object, so memoised cards do not re-render.
    expect(displayNode(ok)).toBe(ok);
    expect(displayNode(bad)).toMatchObject({ id: 'a', text: 'x', width: 120, height: 48 });
    expect(sizeFix(ok)).toEqual({});
    expect(sizeFix(bad)).toEqual({ width: 120, height: 48 });
    // Resizing starts from the drawn box, never from the stored negative size.
    expect(resizeBox(displayBox(bad), 'se', 40, 40, minSize(bad), true)).toEqual({ x: 10, y: 20, width: 160, height: 88 });
  });

  test('moving an undersized card writes its drawn size; other cards keep what is stored', () => {
    const doc = {
      nodes: [
        { id: 'a', type: 'text', text: 'x', x: 0, y: 0, width: -5, height: 1 },
        { id: 'b', type: 'text', text: 'y', x: 0, y: 0, width: 0, height: 0 },
      ],
      edges: [],
    };
    const moved = moveNodes(doc, ['a'], 16, 8);
    expect(moved.nodes[0]).toMatchObject({ x: 16, y: 8, width: 120, height: 48 });
    expect(moved.nodes[1]).toBe(doc.nodes[1]);
  });
});

describe('edge geometry', () => {
  test('boxes side by side connect right to left; stacked ones bottom to top', () => {
    const a = { x: 0, y: 0, width: 100, height: 50 };
    expect(facingSides(a, { x: 300, y: 10, width: 100, height: 50 })).toEqual(['right', 'left']);
    expect(facingSides(a, { x: -300, y: 10, width: 100, height: 50 })).toEqual(['left', 'right']);
    expect(facingSides(a, { x: 10, y: 300, width: 100, height: 50 })).toEqual(['bottom', 'top']);
    const g = edgeGeometry(a, { x: 300, y: 0, width: 100, height: 50 });
    expect(g.start).toEqual([100, 25]);
    expect(g.end).toEqual([300, 25]);
    expect(g.mid[0]).toBeCloseTo(200);
    expect(g.d.startsWith('M100,25 C')).toBe(true);
    expect(edgeGeometry(a, { x: 300, y: 0, width: 100, height: 50 }, 'top', 'top').start).toEqual([50, 0]);
  });
});
