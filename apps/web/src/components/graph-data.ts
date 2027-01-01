// What a graph shows, without drawing it.
import { kindOf, type Kind } from '@cabinet/core/kinds';
import type { ItemSummary } from '../lib/api.ts';

export interface GraphData {
  center: string;
  nodes: ItemSummary[];
  edges: Array<{ source: string; target: string; kind: string }>;
}

/** Where to start when no item was asked for: the one with the most connections, or the first. */
export function busiest(data: GraphData): string | undefined {
  const degree = new Map<string, number>();
  for (const e of data.edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const count = (n: ItemSummary) => degree.get(n.id) ?? 0;
  return data.nodes.reduce<ItemSummary | undefined>((best, n) => (best && count(best) >= count(n) ? best : n), undefined)?.id;
}

/** The kinds in a graph with how many there are, in the order of the kinds. */
export function graphKinds(data: GraphData | undefined, kinds: Kind[]): Array<{ kind: Kind; count: number }> {
  const counts = new Map<string, number>();
  for (const n of data?.nodes ?? []) {
    const id = kindOf(n, kinds).id;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return kinds.flatMap((kind) => (counts.has(kind.id) ? [{ kind, count: counts.get(kind.id)! }] : []));
}

/** The graph without the kinds that are off, and without what only they connected to its centre. The centre always stays. */
export function shownGraph(data: GraphData, kinds: Kind[], off: ReadonlySet<string>): GraphData {
  if (!off.size) return data;
  const on = new Map(data.nodes.filter((n) => n.id === data.center || !off.has(kindOf(n, kinds).id)).map((n) => [n.id, n]));
  const edges = data.edges.filter((e) => on.has(e.source) && on.has(e.target));
  const reached = new Set([data.center]);
  for (let before = 0; before !== reached.size; ) {
    before = reached.size;
    for (const e of edges) {
      if (reached.has(e.source)) reached.add(e.target);
      else if (reached.has(e.target)) reached.add(e.source);
    }
  }
  return { center: data.center, nodes: [...on.values()].filter((n) => reached.has(n.id)), edges: edges.filter((e) => reached.has(e.source)) };
}
