import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { useHereItem } from '../shell/here.ts';
import { Empty } from '../ui/ui.tsx';
import { choose, cut, place, RADIUS, SIZE, type GraphData } from './graph.ts';
import './page.css';

/** What the page in the main sheet is connected to, drawn: one step away, and two. */
export function GraphPanel() {
  const item = useHereItem();
  if (!item) return <Empty title="No page to look at">Open a note, a project or something you saved to see what it is connected to.</Empty>;
  return <Drawing id={item.id} />;
}

function Drawing({ id }: { id: string }) {
  const kinds = useKinds();
  const { data } = useQuery({ queryKey: ['item-graph', id], queryFn: () => api<GraphData>(`/api/items/${encodeURIComponent(id)}/graph?depth=2`), placeholderData: (p) => p });
  const drawn = useMemo(() => {
    if (!data) return null;
    const { picked, lines, all } = choose(data);
    return { spots: place(picked, lines, (i) => itemInfo(i, kinds).title), lines, all };
  }, [data, kinds]);
  if (!drawn) return null;
  const { spots, lines, all } = drawn;
  const spot = new Map(spots.map((s) => [s.item.id, s]));
  const shown = spots.filter((s) => s.step === 1).length;
  return (
    <div data-testid="graph-panel">
      <svg className="pg-graph" viewBox={`0 0 ${SIZE.width} ${SIZE.height}`} role="group" aria-label="What this page is connected to">
        {lines.map(([a, b]) => {
          const [s, t] = [spot.get(a)!, spot.get(b)!];
          return <line key={`${a} ${b}`} x1={s.x} y1={s.y} x2={t.x} y2={t.y} opacity={s.step && t.step ? 0.5 : undefined} />;
        })}
        {spots.map(({ item, step, x, y }) => {
          const { ref, title, color } = itemInfo(item, kinds);
          return (
            <RefLink key={item.id} to={ref} item={item} className={`c-${color} ${['pg-me', '', 'pg-far'][step]}`}>
              <title>{item.title}</title>
              <circle cx={x} cy={y} r={RADIUS[step]} />
              <text x={x} y={y + RADIUS[step] + 12} textAnchor="middle">
                {cut(title, step)}
              </text>
            </RefLink>
          );
        })}
      </svg>
      <p className="pg-none pg-count">
        {all === 0 ? 'Nothing is connected to this yet. Link to it, or from it, with [[.' : `${all} direct ${all === 1 ? 'connection' : 'connections'}${shown < all ? `, ${shown} of them here` : ''}`}
      </p>
      <p className="pg-count">
        <Link to="/graph" search={{ focus: id, depth: undefined }} className="pg-more">
          Open the whole graph
        </Link>
      </p>
    </div>
  );
}
