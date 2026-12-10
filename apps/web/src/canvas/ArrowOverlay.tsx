import type { PointerEvent as ReactPointerEvent } from 'react';
import { CANVAS_SIDES, type CanvasEdge, type CanvasNode, type CanvasSide } from '@cabinet/core/canvas';
import type { Camera } from '../lib/camera.ts';
import { connectSides } from './connect.ts';
import { nodeBox } from './doc-ops.ts';
import { cubicPath, curvePoints, edgeGeometry, nearestSide, sideAnchor, type CurvePoints } from './edges.ts';
import type { Box, Point } from './geometry.ts';
import type { ArrowController } from './useArrows.ts';
import { useSignal } from './useCanvas.ts';
import './arrows.css';

/** Smallest on-screen card that shows connection dots. */
const MIN_DOT_CARD = { width: 48, height: 26 };

interface Props {
  controller: ArrowController;
  camera: Camera;
  nodes: ReadonlyMap<string, CanvasNode>;
  edges: readonly CanvasEdge[];
  selection: ReadonlySet<string>;
  edgeSelection: ReadonlySet<string>;
  /** Another gesture is running, or a tool other than Select is active: no hover dots. */
  busy: boolean;
  onDotDown: (e: ReactPointerEvent, node: string, side: CanvasSide) => void;
  onEndDown: (e: ReactPointerEvent, edge: string, end: 'from' | 'to') => void;
}

/**
 * Screen-space layer above the cards for making arrows: the four connection dots of the
 * hovered and the selected card, the end handles of the selected arrow, the dashed line that
 * follows the pointer with a one-line hint, and the blue ring on the card it would connect to.
 */
export function ArrowOverlay({ controller, camera, nodes, edges, selection, edgeSelection, busy, onDotDown, onEndDown }: Props) {
  const drag = useSignal(controller.drag);
  const pending = useSignal(controller.pending);
  const pointer = useSignal(controller.pointer);
  const hover = useSignal(controller.hover);

  const s = camera.scale;
  const pt = ([x, y]: Point): Point => [x * s + camera.x, y * s + camera.y];
  const screenBox = (b: Box): Box => ({ x: b.x * s + camera.x, y: b.y * s + camera.y, width: b.width * s, height: b.height * s });
  const path = (c: CurvePoints) => cubicPath(pt(c.start), pt(c.c1), pt(c.c2), pt(c.end));
  const box = (id: string | null | undefined) => {
    const n = id ? nodes.get(id) : undefined;
    return n ? nodeBox(n) : null;
  };

  // ---------------------------------------------------------------- the line being drawn
  let line: CurvePoints | null = null;
  let snapped: Point | null = null;
  let target: string | null = null;
  if (drag?.kind === 'new' && drag.moved) {
    const src = box(drag.source);
    const tgt = box(drag.target);
    if (src) {
      const start = sideAnchor(src, drag.side);
      if (tgt && drag.toSide) {
        snapped = sideAnchor(tgt, drag.toSide);
        line = curvePoints(start, drag.side, snapped, drag.toSide);
      } else line = curvePoints(start, drag.side, drag.point);
    }
    target = drag.target;
  } else if (drag?.kind === 'end' && drag.moved) {
    const edge = edges.find((e) => e.id === drag.edge);
    const from = box(edge?.fromNode);
    const to = box(edge?.toNode);
    if (edge && from && to) {
      const g = edgeGeometry(from, to, edge.fromSide, edge.toSide);
      const [fixed, fixedSide] = drag.end === 'to' ? [g.start, g.fromSide] : [g.end, g.toSide];
      const tgt = box(drag.target);
      if (tgt && drag.toSide) {
        snapped = sideAnchor(tgt, drag.toSide);
        line = curvePoints(fixed, fixedSide, snapped, drag.toSide);
      } else line = curvePoints(fixed, fixedSide, drag.point);
    }
    target = drag.target;
  } else if (pending) {
    const src = box(pending.source);
    const tgt = box(pending.candidate);
    if (src && tgt) {
      const [fs, ts] = connectSides(src, tgt, { point: pending.pointer && pointer ? pointer : undefined });
      line = edgeGeometry(src, tgt, fs, ts);
      snapped = line.end;
    } else if (src && pointer && pending.pointer) {
      const fs = nearestSide(src, pointer);
      line = curvePoints(sideAnchor(src, fs), fs, pointer);
    }
    target = pending.candidate;
  }

  // ---------------------------------------------------------------- dots and end handles
  // Cards drawn very small (zoomed far out) get no dots: they would cover the card itself.
  const roomy = (id: string) => {
    const b = box(id);
    return !!b && b.width * s >= MIN_DOT_CARD.width && b.height * s >= MIN_DOT_CARD.height;
  };
  const dotNodes: string[] = [];
  if (drag?.kind === 'new') dotNodes.push(drag.source);
  else if (!drag && !pending && !busy) {
    if (hover && roomy(hover)) dotNodes.push(hover);
    if (selection.size === 1) {
      const [id] = selection;
      if (id !== hover && roomy(id)) dotNodes.push(id);
    }
  }

  let ends: { edge: string; from: Point; to: Point } | null = null;
  if (!drag && !pending && !busy && edgeSelection.size === 1 && selection.size === 0) {
    const [id] = edgeSelection;
    const edge = edges.find((e) => e.id === id);
    const from = box(edge?.fromNode);
    const to = box(edge?.toNode);
    if (edge && from && to) {
      const g = edgeGeometry(from, to, edge.fromSide, edge.toSide);
      ends = { edge: edge.id, from: pt(g.start), to: pt(g.end) };
    }
  }

  const ring = box(target);
  const ringBox = ring ? screenBox(ring) : null;
  const radius = Math.max(4, 10 * s);

  return (
    <div className="cv-arrow-overlay" data-testid="arrow-overlay">
      {ringBox && (
        <div
          className="cv-connect-target"
          data-testid="connect-target"
          data-node={target ?? undefined}
          style={{ left: ringBox.x, top: ringBox.y, width: ringBox.width, height: ringBox.height, borderRadius: radius }}
        />
      )}
      {line && (
        <svg className="cv-connect-svg" aria-hidden>
          <path className="cv-connect-line" data-testid="connect-line" d={path(line)} />
          <circle className="cv-connect-end" cx={pt(line.start)[0]} cy={pt(line.start)[1]} r={5} />
          {snapped && <circle className="cv-connect-end" cx={pt(snapped)[0]} cy={pt(snapped)[1]} r={5} />}
        </svg>
      )}
      {drag?.kind === 'new' && drag.moved && (
        // Mockup 05: what releasing will do, beside the pointer. Pointer-only, so hidden from
        // screen readers (the keyboard path is C, then a card, announced by the live region).
        <p
          className="cv-connect-hint"
          data-testid="connect-hint"
          aria-hidden
          style={{ left: pt(drag.point)[0] + 18, top: pt(drag.point)[1] + 18 }}
        >
          {target ? 'Release to connect.' : 'Release on a card to connect. Release on empty canvas to add a new text card there.'}
        </p>
      )}
      {dotNodes.map((id) => {
        const b = box(id)!;
        return CANVAS_SIDES.map((side) => {
          const [x, y] = pt(sideAnchor(b, side));
          const active = drag?.kind === 'new' && drag.side === side;
          return (
            <span
              key={`${id}-${side}`}
              className="cv-dot"
              data-dot-node={id}
              data-side={side}
              data-active={active || undefined}
              data-testid="connection-dot"
              style={{ left: x, top: y }}
              title="Drag to connect"
              onPointerDown={(e) => onDotDown(e, id, side)}
            />
          );
        });
      })}
      {ends &&
        (['from', 'to'] as const).map((end) => {
          const [x, y] = ends[end];
          return (
            <span
              key={end}
              className="cv-end-handle"
              data-end={end}
              data-testid={`arrow-end-${end}`}
              style={{ left: x, top: y }}
              title="Drag to re-attach"
              onPointerDown={(e) => onEndDown(e, ends.edge, end)}
            />
          );
        })}
    </div>
  );
}
