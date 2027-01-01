// What arranging does to Home, as plain functions. Each change is a step that can be done again on a newer
// layout, so nothing is lost when an agent changes Home while you are arranging it.
import { MAX_COLUMNS, type HomeBlock, type HomeColumn } from '@cabinet/core/layout';

export type Home = HomeColumn[];
export type Op = (home: Home) => Home;

/** Where a block goes: right before another one, or at the end of a column. */
export interface Place {
  col: number;
  before: string | null;
}

/** The smallest and largest share of the width the server keeps. */
const SHARE: [min: number, max: number] = [0.4, 4];
export const HEIGHT: [min: number, max: number] = [70, 640];

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function placeOf(home: Home, id: string): Place | null {
  for (const [col, c] of home.entries()) {
    const at = c.blocks.findIndex((b) => b.id === id);
    if (at >= 0) return { col, before: c.blocks[at + 1]?.id ?? null };
  }
  return null;
}
export const blockOf = (home: Home, id: string): HomeBlock | undefined => home.flatMap((c) => c.blocks).find((b) => b.id === id);

/** True when putting the block there leaves it where it is. */
export function isThere(home: Home, id: string, to: Place): boolean {
  const now = placeOf(home, id);
  return !!now && now.col === to.col && (to.before === id || to.before === now.before);
}

/** Columns that didn't change stay the same object, so they aren't drawn again. */
const setBlocks = (c: HomeColumn, blocks: HomeBlock[]): HomeColumn => (blocks.length === c.blocks.length && blocks.every((b, i) => b === c.blocks[i]) ? c : { ...c, blocks });

/** Add a block, or move it when it is there already. */
export const put =
  (block: HomeBlock, to: Place): Op =>
  (home) => {
    if (to.before === block.id) return home;
    const mine = blockOf(home, block.id) ?? block;
    // What it was put before may have moved or gone meanwhile.
    const near = to.before ? home.findIndex((c) => c.blocks.some((b) => b.id === to.before)) : -1;
    const col = near >= 0 ? near : clamp(to.col, 0, home.length - 1);
    return home.map((c, i) => {
      const rest = c.blocks.filter((b) => b.id !== block.id);
      if (i === col) rest.splice(near >= 0 ? rest.findIndex((b) => b.id === to.before) : rest.length, 0, mine);
      return setBlocks(c, rest);
    });
  };

/** Only moves: a block that was removed meanwhile stays removed. */
export const move =
  (id: string, to: Place): Op =>
  (home) => {
    const block = blockOf(home, id);
    return block ? put(block, to)(home) : home;
  };

export const remove =
  (id: string): Op =>
  (home) =>
    home.map((c) => setBlocks(c, c.blocks.filter((b) => b.id !== id)));

const changed = (b: HomeBlock, change: Partial<HomeBlock>) => Object.fromEntries(Object.entries({ ...b, ...change }).filter(([, v]) => v !== undefined)) as HomeBlock;

/** Change what a block says, also going by what it says then. `undefined` takes a property away. */
export const patch =
  (id: string, change: Partial<HomeBlock> | ((b: HomeBlock) => Partial<HomeBlock>)): Op =>
  (home) =>
    home.map((c) => setBlocks(c, c.blocks.map((b) => (b.id === id ? changed(b, typeof change === 'function' ? change(b) : change) : b))));

/** Where an arrow key takes a block. `stack` is the order of the columns when they are under each other. */
export function stepTo(home: Home, id: string, key: string, stack?: number[]): Place | null {
  const col = home.findIndex((c) => c.blocks.some((b) => b.id === id));
  if (col < 0) return null;
  const blocks = home[col].blocks;
  const at = blocks.findIndex((b) => b.id === id);
  const beside = (by: number) => (home[col + by] ? { col: col + by, before: home[col + by].blocks[at]?.id ?? null } : null);
  const next = (by: number) => stack?.[stack.indexOf(col) + by];
  switch (key) {
    case 'ArrowUp': {
      if (at > 0) return { col, before: blocks[at - 1].id };
      const above = next(-1);
      return above === undefined ? null : { col: above, before: null };
    }
    case 'ArrowDown': {
      if (at < blocks.length - 1) return { col, before: blocks[at + 2]?.id ?? null };
      const below = next(1);
      return below === undefined ? null : { col: below, before: home[below].blocks[0]?.id ?? null };
    }
    case 'ArrowLeft':
      return stack ? null : beside(-1);
    case 'ArrowRight':
      return stack ? null : beside(1);
    default:
      return null;
  }
}

// ------------------------------------------------------------ columns

/** The column that matters most: the widest, or of two as wide the one with today's note. It is first on a phone. */
export function mainColumn(home: Home): number {
  const widest = Math.max(...home.map((c) => c.width));
  const wide = home.flatMap((c, i) => (c.width === widest ? [i] : []));
  return wide.find((i) => home[i].blocks.some((b) => b.type === 'today')) ?? wide[0] ?? 0;
}

/** The order the columns have when they are under each other. */
export function stackOrder(home: Home): number[] {
  const main = mainColumn(home);
  return [main, ...home.flatMap((_, i) => (i === main ? [] : [i]))];
}

/** Move the line between a column and the next by a share of the width. `least` is the narrowest either may get. */
export const resizeColumns =
  (col: number, by: number, least = 0): Op =>
  (home) => {
    const [a, b] = [home[col], home[col + 1]];
    if (!a || !b) return home;
    const both = a.width + b.width;
    const lo = Math.min(Math.max(SHARE[0], least, both - SHARE[1]), both / 2);
    const width = round(clamp(a.width + by, lo, both - lo));
    if (width === a.width) return home;
    return home.map((c, i) => (i === col ? { ...c, width } : i === col + 1 ? { ...c, width: round(both - width) } : c));
  };

export const addColumn =
  (have: number): Op =>
  (home) =>
    home.length === have && have < MAX_COLUMNS ? [...home, { width: round(home.reduce((n, c) => n + c.width, 0) / have), blocks: [] }] : home;

/** The column that goes when there should be one less: the last empty one, or else the last. */
export function spareColumn(home: Home): number {
  const empty = home.findLastIndex((c) => !c.blocks.length);
  return empty >= 0 ? empty : home.length - 1;
}

/** Take a column away. What is in it goes to the end of the one before it, or of the next. */
export const removeColumn =
  (col: number, have: number): Op =>
  (home) => {
    if (home.length !== have || have < 2 || !home[col]) return home;
    const to = col ? col - 1 : 1;
    const rest = home[col].blocks;
    return home.map((c, i) => (i === to && rest.length ? { ...c, blocks: [...c.blocks, ...rest] } : c)).filter((_, i) => i !== col);
  };

/** Undo of `removeColumn`: a column with these blocks, wherever they are now. */
export const restoreColumn =
  (col: number, column: HomeColumn): Op =>
  (home) => {
    if (home.length >= MAX_COLUMNS) return home;
    const ids = new Set(column.blocks.map((b) => b.id));
    const mine = home.flatMap((c) => c.blocks).filter((b) => ids.has(b.id));
    const rest = home.map((c) => setBlocks(c, c.blocks.filter((b) => !ids.has(b.id))));
    rest.splice(col, 0, { ...column, blocks: column.blocks.flatMap((b) => mine.find((m) => m.id === b.id) ?? []) });
    return rest;
  };

// ------------------------------------------------------------ where the pointer is

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface ColumnBox extends Box {
  blocks: Array<Box & { id: string }>;
}

const off = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0);

/** The place under the pointer. Columns can be next to each other, or some under others in a narrow window. */
export function dropAt(columns: ColumnBox[], x: number, y: number): Place | null {
  if (!columns.length) return null;
  const aside = columns.map((c) => off(x, c.left, c.right));
  const nearest = Math.min(...aside);
  let col = -1;
  for (const [i, c] of columns.entries()) {
    // Those in line with the pointer: the nearest one sideways, and any other that starts where it does.
    if (aside[i] > nearest + 1) continue;
    if (col < 0 || off(y, c.top, c.bottom) < off(y, columns[col].top, columns[col].bottom)) col = i;
  }
  const before = columns[col].blocks.find((b) => y < (b.top + b.bottom) / 2);
  return { col, before: before?.id ?? null };
}
