import { describe, expect, test } from 'vitest';
import { canvasMeta, editedAgo, uniqueCanvasName } from '../src/canvas/format.ts';

describe('canvas names and meta', () => {
  test('duplicate names get a number', () => {
    expect(uniqueCanvasName('Untitled canvas', ['Main'])).toBe('Untitled canvas');
    expect(uniqueCanvasName('Untitled canvas', ['untitled canvas', 'Untitled canvas 2'])).toBe('Untitled canvas 3');
    expect(uniqueCanvasName('  ', [])).toBe('Untitled canvas');
  });

  test('tile meta line', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(canvasMeta({ nodeCount: 9, edgeCount: 4 })).toBe('9 items, 4 arrows');
    expect(canvasMeta({ nodeCount: 1, edgeCount: 1 })).toBe('1 item, 1 arrow');
    expect(canvasMeta({ nodeCount: 2, edgeCount: 0 })).toBe('2 items');
    expect(editedAgo('2026-12-10T10:00:00Z', now)).toBe('2 hours ago');
    expect(editedAgo('2026-12-10T11:59:30Z', now)).toBe('just now');
    expect(editedAgo('2026-12-03T12:00:00Z', now)).toBe('1 week ago');
    expect(editedAgo('2026-12-07T12:00:00Z', now)).toBe('3 days ago');
  });
});
