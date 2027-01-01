import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { useGo } from '../lib/go.tsx';
import { busiest, graphKinds, shownGraph, type GraphData } from '../components/graph-data.ts';
import { GraphCanvas } from '../components/GraphCanvas.tsx';
import { GraphItems, GraphPick } from '../components/GraphParts.tsx';
import { Button, Empty } from '../ui/ui.tsx';

/** `/graph`: what is connected to one item, and to that. The sheet is its frame. */
export function GraphPage() {
  const s = useSearch({ strict: false }) as { focus?: string; depth?: number };
  const navigate = useNavigate();
  const go = useGo();
  const kinds = useKinds();
  /** With nothing asked for, it starts at what has the most connections among what changed lately. */
  const recent = useQuery({ queryKey: ['items', 'graph-start'], queryFn: () => api<GraphData>('/api/library/graph?exclude=project,collection&sort=updated&limit=100'), enabled: !s.focus });
  const start = useMemo(() => recent.data && busiest(recent.data), [recent.data]);
  const focus = s.focus ?? start;
  const [depth, setDepth] = useState(s.depth ?? 2);
  /** Kinds that are left out. */
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | undefined>();
  useEffect(() => {
    setExpanded([]);
    setSelected(undefined);
  }, [focus]);
  const graph = useQuery({
    queryKey: ['graph-page', focus, depth, expanded],
    enabled: !!focus,
    placeholderData: (p) => p,
    queryFn: async () => {
      const base = await api<GraphData>(`/api/items/${focus}/graph?depth=${depth}`);
      // Picking a dot adds what is one step away from it.
      const extra = await Promise.all(expanded.map((id) => api<GraphData>(`/api/items/${id}/graph?depth=1`)));
      const nodes = new Map(base.nodes.map((n) => [n.id, n]));
      const edges = new Map(base.edges.map((e) => [e.source + '>' + e.target, e]));
      for (const g of extra) {
        for (const n of g.nodes) nodes.set(n.id, n);
        for (const e of g.edges) edges.set(e.source + '>' + e.target, e);
      }
      return { center: base.center, nodes: [...nodes.values()], edges: [...edges.values()] };
    },
  });
  const all = graph.data;
  const shown = useMemo(() => all && shownGraph(all, kinds, off), [all, kinds, off]);
  const picked = shown?.nodes.find((n) => n.id === selected) ?? shown?.nodes.find((n) => n.id === shown.center);
  const pick = (id: string) => {
    setSelected(id);
    setExpanded((e) => (e.includes(id) || id === focus ? e : [...e, id]));
  };
  const flip = (id: string) => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    setOff(next);
  };

  if (recent.data && !focus) {
    return (
      <Empty title="Nothing to draw yet">Save something, or link two notes with [[their names]], and it shows up here.</Empty>
    );
  }
  return (
    <div className="gr">
      <GraphCanvas data={shown} height="fill" framed selected={selected} onSelect={pick} onOpen={(id) => go(`item:${id}`)} />
      <div className="gr-over">
        <header className="gr-top">
          <div>
            <h1 className="page-title">Graph</h1>
            <p>Click a dot to see what it is connected to. Double-click to open it.</p>
          </div>
          <label className="ui-group gr-depth">
            Steps
            <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} data-testid="graph-depth">
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </label>
        </header>
        <footer className="gr-foot">
          <div className="gr-kinds" role="group" aria-label="Show">
            {graphKinds(all, kinds).map(({ kind, count }) => (
              <button key={kind.id} type="button" className={`gr-kind c-${kind.color}`} aria-pressed={!off.has(kind.id)} onClick={() => flip(kind.id)}>
                <i aria-hidden />
                {kind.plural}
                <small>{count}</small>
              </button>
            ))}
            {shown && <GraphItems nodes={shown.nodes} onPick={pick} />}
          </div>
          {picked && (
            <GraphPick item={picked}>{picked.id !== focus && <Button onClick={() => void navigate({ to: '/graph', search: { focus: picked.id, depth } as never })}>Centre here</Button>}</GraphPick>
          )}
        </footer>
      </div>
    </div>
  );
}
