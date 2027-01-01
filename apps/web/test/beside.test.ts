import { beforeEach, describe, expect, test } from 'vitest';
import { backBeside, besideItem, closeBeside, followBeside, getBeside, openBeside, openTool } from '../src/shell/beside.ts';

describe('the page beside', () => {
  beforeEach(() => void closeBeside());

  test('following links keeps a way back', () => {
    openBeside('item:a');
    followBeside('item:b');
    followBeside('item:c');
    expect(getBeside()).toMatchObject({ tool: 'page', ref: 'item:c', trail: ['item:a', 'item:b'] });
    backBeside();
    backBeside();
    expect(besideItem(getBeside())).toBe('a');
    expect(getBeside()?.trail).toEqual([]);
    backBeside();
    expect(besideItem(getBeside())).toBe('a');
  });

  test('something opened from elsewhere starts a new trail', () => {
    openBeside('item:a');
    followBeside('item:b');
    openBeside('item:c');
    expect(getBeside()?.trail).toBeUndefined();
    openTool('graph');
    followBeside('item:d');
    expect(getBeside()).toEqual({ tool: 'page', ref: 'item:d', trail: undefined });
  });
});
