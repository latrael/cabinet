// Arranging Home: what each change does to a layout, also to one that changed meanwhile, and where a drop lands.

import { describe, expect, it } from 'vitest';
import { DEFAULT_KINDS } from '@cabinet/core/kinds';
import type { HomeBlock, HomeColumn } from '@cabinet/core/layout';
import type { ItemSummary } from '@cabinet/core/types';
import { addColumn, dropAt, isThere, mainColumn, move, patch, put, remove, removeColumn, resizeColumns, restoreColumn, spareColumn, stackOrder, stepTo, type ColumnBox, type Home } from '../src/home/ops.ts';
import { cardLine, isUnderWay, opening, pickItems, progressOf } from '../src/home/show.ts';

const column = (width: number, ...ids: string[]): HomeColumn => ({ width, blocks: ids.map((id) => ({ id, type: id.split('-')[0] }) as HomeBlock) });
const ids = (home: Home) => home.map((c) => c.blocks.map((b) => b.id).join(' '));
const home = (): Home => [column(1, 'photo', 'inbox'), column(2, 'today', 'kind'), column(1.2, 'tasks', 'found', 'past')];

describe('moving blocks', () => {
  it('moves between and within columns, and leaves the other columns as they were', () => {
    const was = home();
    const now = move('found', { col: 0, before: 'inbox' })(was);
    expect(ids(now)).toEqual(['photo found inbox', 'today kind', 'tasks past']);
    expect(now[1]).toBe(was[1]);
    expect(ids(move('tasks', { col: 2, before: 'past' })(was))).toEqual(['photo inbox', 'today kind', 'found tasks past']);
    expect(ids(move('tasks', { col: 1, before: null })(was))).toEqual(['photo inbox', 'today kind tasks', 'found past']);
  });

  it('knows when a drop changes nothing', () => {
    expect(isThere(home(), 'found', { col: 2, before: 'found' })).toBe(true);
    expect(isThere(home(), 'found', { col: 2, before: 'past' })).toBe(true);
    expect(isThere(home(), 'found', { col: 2, before: null })).toBe(false);
    expect(isThere(home(), 'past', { col: 2, before: null })).toBe(true);
  });

  it('follows the block it was put before when that one moved meanwhile', () => {
    const changed = move('inbox', { col: 1, before: 'kind' })(home());
    expect(ids(move('found', { col: 0, before: 'inbox' })(changed))).toEqual(['photo', 'today found inbox kind', 'tasks past']);
  });

  it('falls back to the end of the column when that one is gone, and to the last column when the column is', () => {
    expect(ids(move('found', { col: 0, before: 'inbox' })(remove('inbox')(home())))).toEqual(['photo found', 'today kind', 'tasks past']);
    expect(ids(move('photo', { col: 2, before: null })(home().slice(0, 2)))).toEqual(['inbox', 'today kind photo']);
  });

  it('does not bring back what was removed meanwhile, unless it is put back on purpose', () => {
    const without = remove('found')(home());
    expect(ids(move('found', { col: 0, before: null })(without))).toEqual(ids(without));
    expect(ids(put({ id: 'found', type: 'found' } as HomeBlock, { col: 2, before: 'past' })(without))).toEqual(ids(home()));
  });

  it('changes what a block says and takes away what is undefined', () => {
    const named = patch('photo', { title: 'Sea', height: 200 })(home());
    expect(named[0].blocks[0]).toEqual({ id: 'photo', type: 'photo', title: 'Sea', height: 200 });
    expect(patch('photo', { title: undefined })(named)[0].blocks[0]).toEqual({ id: 'photo', type: 'photo', height: 200 });
  });
});

describe('arrow keys', () => {
  const go = (id: string, key: string, stack?: number[]) => {
    const to = stepTo(home(), id, key, stack);
    return to && ids(move(id, to)(home()));
  };

  it('step through a column and over to the next', () => {
    expect(go('found', 'ArrowUp')?.[2]).toBe('found tasks past');
    expect(go('found', 'ArrowDown')?.[2]).toBe('tasks past found');
    expect(go('tasks', 'ArrowUp')).toBeNull();
    expect(go('inbox', 'ArrowRight')).toEqual(['photo', 'today inbox kind', 'tasks found past']);
    expect(go('photo', 'ArrowLeft')).toBeNull();
  });

  it('go on into the next column when they are under each other', () => {
    const stack = stackOrder(home());
    expect(stack).toEqual([1, 0, 2]);
    expect(go('kind', 'ArrowDown', stack)).toEqual(['kind photo inbox', 'today', 'tasks found past']);
    expect(go('photo', 'ArrowUp', stack)).toEqual(['inbox', 'today kind photo', 'tasks found past']);
    expect(go('today', 'ArrowUp', stack)).toBeNull();
    expect(go('photo', 'ArrowRight', stack)).toBeNull();
  });
});

describe('columns', () => {
  it('puts the widest first on a phone, or the one with today when they are as wide', () => {
    expect(mainColumn(home())).toBe(1);
    expect(mainColumn([column(1, 'photo'), column(1, 'today'), column(1)])).toBe(1);
    expect(mainColumn([column(1, 'photo'), column(1)])).toBe(0);
  });

  it('keep their joint width when the line between them moves, and never get too thin', () => {
    const widths = (h: Home) => h.map((c) => c.width);
    expect(widths(resizeColumns(0, 0.5)(home()))).toEqual([1.5, 1.5, 1.2]);
    expect(widths(resizeColumns(0, -5, 0.7)(home()))).toEqual([0.7, 2.3, 1.2]);
    expect(widths(resizeColumns(1, 9, 0.7)(home()))).toEqual([1, 2.5, 0.7]);
    expect(widths(resizeColumns(2, 1)(home()))).toEqual([1, 2, 1.2]);
  });

  it('can be added up to four, once per press', () => {
    const four = addColumn(3)(home());
    expect(four.map((c) => c.width)).toEqual([1, 2, 1.2, 1.4]);
    expect(addColumn(3)(four)).toBe(four);
    expect(addColumn(4)(four)).toBe(four);
  });

  it('hand over their blocks when they go, and get them back with Undo', () => {
    expect(spareColumn(home())).toBe(2);
    expect(spareColumn([column(1), column(1, 'today')])).toBe(0);
    const two = removeColumn(2, 3)(home());
    expect(ids(two)).toEqual(['photo inbox', 'today kind tasks found past']);
    expect(removeColumn(2, 3)(two)).toBe(two);
    // One of them was removed and another moved in the meantime.
    const later = move('found', { col: 0, before: null })(remove('past')(two));
    expect(ids(restoreColumn(2, home()[2])(later))).toEqual(['photo inbox', 'today kind', 'tasks found']);
    expect(ids(removeColumn(0, 3)(home()))).toEqual(['today kind photo inbox', 'tasks found past']);
  });
});

describe('where a drop lands', () => {
  const box = (left: number, top: number, blocks: Array<[string, number]>, bottom = 800): ColumnBox => {
    let y = top;
    return { left, right: left + 200, top, bottom, blocks: blocks.map(([id, h]) => ({ id, left, right: left + 200, top: y, bottom: (y += h) })) };
  };
  const beside = [box(0, 0, [['a', 100], ['b', 100]]), box(220, 0, [['c', 300]]), box(440, 0, [])];

  it('is before the block whose upper half the pointer is on', () => {
    expect(dropAt(beside, 50, 40)).toEqual({ col: 0, before: 'a' });
    expect(dropAt(beside, 50, 60)).toEqual({ col: 0, before: 'b' });
    expect(dropAt(beside, 50, 700)).toEqual({ col: 0, before: null });
    expect(dropAt(beside, 230, 10)).toEqual({ col: 1, before: 'c' });
    expect(dropAt(beside, 900, 10)).toEqual({ col: 2, before: null });
    expect(dropAt([], 0, 0)).toBeNull();
  });

  it('works when one column is under another', () => {
    const under = [box(0, 0, [['a', 100]], 100), box(220, 0, [['c', 300]]), box(0, 120, [['d', 100]], 220)];
    expect(dropAt(under, 50, 150)).toEqual({ col: 2, before: 'd' });
    expect(dropAt(under, 50, 20)).toEqual({ col: 0, before: 'a' });
    expect(dropAt(under, 50, 500)).toEqual({ col: 2, before: null });
  });
});

describe('what the blocks show', () => {
  const kind = (id: string) => DEFAULT_KINDS.find((k) => k.id === id)!;
  const item = (title: string, fields: Record<string, unknown>, more: Partial<ItemSummary> = {}) => ({ id: title, title, tags: [], fields, ...more }) as unknown as ItemSummary;

  it('keeps to the stage it was asked for, and puts what rests last', () => {
    const all = [item('Bench', { stage: 'Parked' }), item('Lamp', { stage: 'Active' }), item('Shelf', { stage: 'active' })];
    const names = (list: ItemSummary[]) => list.map((i) => i.title);
    expect(names(pickItems(all, kind('project'), { stage: 'Active' }, 5))).toEqual(['Lamp', 'Shelf']);
    expect(names(pickItems(all, kind('project'), undefined, 2))).toEqual(['Lamp', 'Shelf']);
    expect(names(pickItems(all, kind('project'), undefined, 9)).at(-1)).toBe('Bench');
    // nobody said how anything stands yet
    const unsaid = [item('Lamp', {}), item('Shelf', { next: 'Sand it' }), item('Bench', { stage: 'Done' })];
    expect(names(pickItems(unsaid, kind('project'), { stage: 'Active' }, 5))).toEqual(['Lamp', 'Shelf']);
    expect(names(pickItems(unsaid.slice(0, 2), kind('project'), { stage: 'Done' }, 5))).toEqual([]);
  });

  it('says the next step, or how it starts', () => {
    expect(cardLine(item('Lamp', { next: 'Glue the ribs' }, { excerpt: 'A lamp.' }), kind('project'))).toBe('Glue the ribs');
    expect(cardLine(item('Lamp', {}, { excerpt: 'A lamp.' }), kind('project'))).toBe('A lamp.');
  });

  it('finds how far along something is, and whether that is under way', () => {
    const half = item('Course', { progress: '4/12' });
    expect(progressOf(half, kind('class'))).toEqual([4, 12]);
    expect(isUnderWay(half, kind('class'))).toBe(true);
    expect(isUnderWay(item('Course', { progress: '12/12' }), kind('class'))).toBe(false);
    expect(isUnderWay(item('Course', {}), kind('class'))).toBe(false);
  });

  it('reads the start of a page without its marks', () => {
    expect(opening('A lamp for the corner. [!green half] Build order - [x] Cut the paper - [ ] Glue')).toBe('A lamp for the corner. Build order Cut the paper Glue');
    expect(opening('Two chairs and a rug. Related quiet-rooms: the same idea')).toBe('Two chairs and a rug.');
    expect(opening('Related work by others, and [[quiet-rooms]] too')).toBe('Related work by others, and quiet rooms too');
  });
});
