import { memo } from 'react';
import type { CanvasEdge, CanvasNode } from '@cabinet/core/canvas';
import { edgeGeometry } from './edges.ts';
import type { Box, Point } from './geometry.ts';
import { useSignal, type Signal } from './useCanvas.ts';

interface EdgeProps {
  edge: CanvasEdge;
  from: Box;
  to: Box;
  selected: boolean;
  /** Both ends are being dragged: the whole arrow follows `--drag-dx/--drag-dy`. */
  moving?: boolean;
}

/**
 * One arrow: a curve with an arrowhead, an invisible wide stroke to click, and its label.
 * Basic drawing; arrow creation and editing come with #35.
 */
export const EdgeView = memo(function EdgeView({ edge, from, to, selected, moving }: EdgeProps) {
  const g = edgeGeometry(from, to, edge.fromSide, edge.toSide);
  const end = edge.toEnd ?? 'arrow';
  const start = edge.fromEnd ?? 'none';
  const marker = selected ? 'url(#cv-arrow-selected)' : 'url(#cv-arrow)';
  const label = edge.label?.trim();
  const width = label ? label.length * 7.4 + 22 : 0;
  return (
    <g className="cv-edge" data-edge-id={edge.id} data-selected={selected || undefined} data-moving={moving || undefined}>
      <path className="cv-edge-hit" d={g.d} />
      <path className="cv-edge-line" d={g.d} markerEnd={end === 'arrow' ? marker : undefined} markerStart={start === 'arrow' ? marker : undefined} />
      {label && (
        <g className="cv-edge-label" transform={`translate(${g.mid[0]},${g.mid[1]})`}>
          <rect x={-width / 2} y={-12} width={width} height={24} rx={8} />
          <text textAnchor="middle" dy="0.35em">
            {label}
          </text>
        </g>
      )}
    </g>
  );
});

/** An arrow with exactly one end being dragged: re-drawn every frame from the drag offset. */
function FollowingEdge({ edge, from, to, fromMoves, selected, drag }: EdgeProps & { fromMoves: boolean; drag: Signal<Point> }) {
  const [dx, dy] = useSignal(drag);
  const shift = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
  return <EdgeView edge={edge} from={fromMoves ? shift(from) : from} to={fromMoves ? to : shift(to)} selected={selected} />;
}

interface LayerProps {
  edges: CanvasEdge[];
  nodes: ReadonlyMap<string, CanvasNode>;
  selected: ReadonlySet<string>;
  moving: ReadonlySet<string> | null;
  drag: Signal<Point>;
}

/** The SVG layer under the cards. Edges whose ends are not rendered are skipped. */
export const EdgeLayer = memo(function EdgeLayer({ edges, nodes, selected, moving, drag }: LayerProps) {
  return (
    <svg className="cv-edges" aria-hidden width="1" height="1">
      <defs>
        <marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0,1 L9,5 L0,9 z" className="cv-arrowhead" />
        </marker>
        <marker id="cv-arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0,1 L9,5 L0,9 z" className="cv-arrowhead cv-arrowhead-selected" />
        </marker>
      </defs>
      {edges.map((edge) => {
        const from = nodes.get(edge.fromNode);
        const to = nodes.get(edge.toNode);
        if (!from || !to) return null;
        const fromMoves = !!moving?.has(edge.fromNode);
        const toMoves = !!moving?.has(edge.toNode);
        const isSelected = selected.has(edge.id);
        if (fromMoves !== toMoves) return <FollowingEdge key={edge.id} edge={edge} from={from} to={to} fromMoves={fromMoves} selected={isSelected} drag={drag} />;
        return <EdgeView key={edge.id} edge={edge} from={from} to={to} selected={isSelected} moving={fromMoves && toMoves} />;
      })}
    </svg>
  );
});
