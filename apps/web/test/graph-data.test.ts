// What the graph page shows: the kinds in it, and the graph without the ones that are off.
import { describe, expect, it } from 'vitest';
import { DEFAULT_KINDS } from '@cabinet/core/kinds';
import { busiest, graphKinds, shownGraph, type GraphData } from '../src/components/graph-data.ts';
import type { ItemSummary } from '../src/lib/api.ts';

const item = (id: string, type: string, kind?: string) => ({ id, slug: id, title: id, type, tags: [], ...(kind ? { kind } : {}) }) as unknown as ItemSummary;
const edge = (source: string, target: string) => ({ source, target, kind: 'body' });

/** bench - glue - oak, and bench - idea. Only glue is a link. */
const data: GraphData = {
  center: 'bench',
  nodes: [item('bench', 'note'), item('glue', 'article'), item('oak', 'note'), item('idea', 'note')],
  edges: [edge('bench', 'glue'), edge('glue', 'oak'), edge('idea', 'bench')],
};

describe('graphKinds', () => {
  it('counts the kinds that are there, in the order of the kinds', () => {
    const counts = graphKinds(data, DEFAULT_KINDS);
    expect(counts.reduce((n, k) => n + k.count, 0)).toBe(4);
    const order = counts.map((k) => DEFAULT_KINDS.indexOf(k.kind));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it('is empty without a graph', () => {
    expect(graphKinds(undefined, DEFAULT_KINDS)).toEqual([]);
  });
});

describe('busiest', () => {
  it('is the item with the most connections, the first of them when there are more', () => {
    expect(busiest(data)).toBe('bench');
    expect(busiest({ ...data, edges: [edge('oak', 'glue'), edge('idea', 'glue')] })).toBe('glue');
    expect(busiest({ ...data, edges: [] })).toBe('bench');
    expect(busiest({ center: '', nodes: [], edges: [] })).toBeUndefined();
  });
});

describe('shownGraph', () => {
  const kindOfGlue = graphKinds({ ...data, nodes: [data.nodes[1]] }, DEFAULT_KINDS)[0].kind.id;
  const kindOfBench = graphKinds({ ...data, nodes: [data.nodes[0]] }, DEFAULT_KINDS)[0].kind.id;

  it('is the same graph when nothing is off', () => {
    expect(shownGraph(data, DEFAULT_KINDS, new Set())).toBe(data);
  });
  it('leaves out a kind, and what only it connected to the middle', () => {
    expect(kindOfGlue).not.toBe(kindOfBench);
    const shown = shownGraph(data, DEFAULT_KINDS, new Set([kindOfGlue]));
    expect(shown.nodes.map((n) => n.id)).toEqual(['bench', 'idea']);
    expect(shown.edges).toEqual([edge('idea', 'bench')]);
  });
  it('always keeps the middle', () => {
    const shown = shownGraph(data, DEFAULT_KINDS, new Set([kindOfBench]));
    expect(shown.nodes.map((n) => n.id)).toContain('bench');
  });
});
