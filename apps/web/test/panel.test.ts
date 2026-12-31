import { describe, expect, it } from 'vitest';
import { foldOrResize } from '../src/lib/panel.ts';

const SIDEBAR = { min: 180, folded: 56 };

describe('foldOrResize', () => {
  const drag = (open: boolean, width: number, from: number) => foldOrResize(SIDEBAR, open, { width, from, by: 'drag' });
  const key = (open: boolean, width: number, from: number) => foldOrResize(SIDEBAR, open, { width, from, by: 'key' });

  it('a drag resizes, and folds past halfway to the folded width', () => {
    expect(drag(true, 260, 220)).toEqual({ open: true, width: 260 });
    expect(drag(true, 130, 220)).toEqual({ open: true, width: 130 }); // kept at the smallest width by the caller
    expect(drag(true, 100, 220).open).toBe(false);
  });

  it('a drag that folds keeps the width from before it, to come back to', () => {
    expect(drag(true, 60, 300)).toEqual({ open: false, width: 300 });
    expect(drag(false, 70, 56)).toEqual({ open: false, width: undefined });
  });

  it('a folded panel opens when it is dragged out', () => {
    expect(drag(false, 119, 56)).toEqual({ open: true, width: 119 });
  });

  it('with the keys, one step past the smallest width folds and one step out opens', () => {
    expect(key(true, 204, 220)).toEqual({ open: true, width: 204 });
    expect(key(true, 164, 180)).toEqual({ open: false });
    expect(key(false, 72, 56)).toEqual({ open: true });
    expect(key(false, 40, 56)).toEqual({ open: false });
    expect(key(true, 56, 220)).toEqual({ open: false }); // Home
    expect(key(false, 340, 56)).toEqual({ open: true, width: 340 }); // End
  });
});
