// What a graph shows, without drawing it.
import { kindOf, type Kind } from '@cabinet/core/kinds';
import type { ItemSummary } from '../lib/api.ts';

export interface GraphData {
  center: string;
  nodes: ItemSummary[];
  edges: Array<{ source: string; target: string; kind: string }>;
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
