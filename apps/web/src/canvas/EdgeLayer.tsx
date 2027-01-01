import { memo, useEffect, useState } from 'react';
import type { CanvasEdge, CanvasNode } from '@cabinet/core/canvas';
import { resolveCanvasColor } from './colors.ts';
import { arrowheadPath, cubicPath, edgeGeometry, offsetAlong } from './edges.ts';
import type { Box, Point } from './geometry.ts';
import { useSignal, type Signal } from './useCanvas.ts';

/** Labels: Libre Franklin 12px on the colour of the canvas, so the line breaks off around them. */
const LABEL_FONT = "500 12px 'Libre Franklin Variable', ui-sans-serif, system-ui, sans-serif";
const LABEL_PAD = 6;
const LABEL_HEIGHT = 20;

/** Between an arrowhead's tip and the card. */
const TIP_GAP = 3;

let measureCtx: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

/** Width of a label in world pixels. Falls back to an estimate where canvas text is unavailable (tests). */
export function labelWidth(label: string): number {
  let w = widths.get(label);
  if (w !== undefined) return w;
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = LABEL_FONT;
    w = measureCtx.measureText(label).width;
  } else w = label.length * 6.6;
  w = Math.ceil(w) + LABEL_PAD * 2;
  widths.set(label, w);
  return w;
}

/** Re-measure labels once the web font has loaded (the first measure may use a fallback font). */
function useFontsReady(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => {
      if (!live) return;
      widths.clear();
      setVersion(1);
    });
    return () => {
      live = false;
    };
  }, []);
  return version;
}

interface EdgeProps {
  edge: CanvasEdge;
  from: Box;
  to: Box;
  selected: boolean;
  /** Both ends are being dragged: the whole arrow follows `--drag-dx/--drag-dy`. */
  moving?: boolean;
  /** Bumped when label widths must be re-measured. */
  fonts?: number;
}

/**
 * One arrow: a cubic curve from side to side, arrowheads where `toEnd` / `fromEnd` say, an
 * invisible 14px stroke to click, and its label unrotated on the midpoint.
 * Selected arrows are accent blue; others take their preset colour or a quiet ink.
 */
export const EdgeView = memo(function EdgeView({ edge, from, to, selected, moving }: EdgeProps) {
  const g = edgeGeometry(from, to, edge.fromSide, edge.toSide);
  const toArrow = (edge.toEnd ?? 'arrow') === 'arrow';
  const fromArrow = (edge.fromEnd ?? 'none') === 'arrow';
  // An arrowhead stands a little off the card it points at; the line stops just inside its tip.
  const startTip = offsetAlong(g.start, g.fromSide, TIP_GAP);
  const endTip = offsetAlong(g.end, g.toSide, TIP_GAP);
  const start = fromArrow ? offsetAlong(startTip, g.fromSide, 1) : g.start;
  const end = toArrow ? offsetAlong(endTip, g.toSide, 1) : g.end;
  const label = typeof edge.label === 'string' ? edge.label.trim() : '';
  const width = label ? labelWidth(label) : 0;
  const color = selected ? undefined : resolveCanvasColor(edge.color);
  return (
    <g
      className="cv-edge"
      data-edge-id={edge.id}
      data-selected={selected || undefined}
      data-moving={moving || undefined}
      data-colored={color ? true : undefined}
      style={color ? { color } : undefined}
    >
      <path className="cv-edge-hit" d={g.d} />
      <path className="cv-edge-line" d={cubicPath(start, g.c1, g.c2, end)} />
      {toArrow && <path className="cv-arrowhead" d={arrowheadPath(endTip, g.toSide)} />}
      {fromArrow && <path className="cv-arrowhead" d={arrowheadPath(startTip, g.fromSide)} />}
      {label && (
        <g className="cv-edge-label" transform={`translate(${Math.round(g.mid[0])},${Math.round(g.mid[1])})`}>
          <rect x={-width / 2} y={-LABEL_HEIGHT / 2} width={width} height={LABEL_HEIGHT} rx={4} />
          <text textAnchor="middle" dy="0.35em">
            {label}
          </text>
        </g>
      )}
    </g>
  );
});

/** An arrow with exactly one end being dragged: re-drawn every frame from the drag offset. */
function FollowingEdge({ edge, from, to, fromMoves, selected, drag, fonts }: EdgeProps & { fromMoves: boolean; drag: Signal<Point> }) {
  const [dx, dy] = useSignal(drag);
  const shift = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
  return <EdgeView edge={edge} from={fromMoves ? shift(from) : from} to={fromMoves ? to : shift(to)} selected={selected} fonts={fonts} />;
}

interface LayerProps {
  edges: CanvasEdge[];
  nodes: ReadonlyMap<string, CanvasNode>;
  selected: ReadonlySet<string>;
  moving: ReadonlySet<string> | null;
  drag: Signal<Point>;
  /** An arrow whose end is being re-attached: drawn by the connector overlay instead. */
  hidden?: string | null;
}

/** The SVG layer under the cards. Edges whose ends are not rendered are skipped. */
export const EdgeLayer = memo(function EdgeLayer({ edges, nodes, selected, moving, drag, hidden }: LayerProps) {
  const fonts = useFontsReady();
  return (
    <svg className="cv-edges" aria-hidden width="1" height="1">
      {edges.map((edge) => {
        if (edge.id === hidden) return null;
        const from = nodes.get(edge.fromNode);
        const to = nodes.get(edge.toNode);
        if (!from || !to) return null;
        const fromMoves = !!moving?.has(edge.fromNode);
        const toMoves = !!moving?.has(edge.toNode);
        const isSelected = selected.has(edge.id);
        if (fromMoves !== toMoves) return <FollowingEdge key={edge.id} edge={edge} from={from} to={to} fromMoves={fromMoves} selected={isSelected} drag={drag} fonts={fonts} />;
        return <EdgeView key={edge.id} edge={edge} from={from} to={to} selected={isSelected} moving={fromMoves && toMoves} fonts={fonts} />;
      })}
    </svg>
  );
});
