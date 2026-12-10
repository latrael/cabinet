// Making and editing arrows (#35): dragging from a connection dot, re-attaching an end,
// Connect in the selection bar, the C keyboard flow, and opening the arrow editor.
//
// Fast-changing state (the drag, the pointer, the hovered card) lives in signals so only the
// connector overlay re-renders while the pointer moves. Everything that changes the document is
// one undoable `store.commit`.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { CanvasNode, CanvasSide, CanvasTextNode } from '@cabinet/core/canvas';
import { connectSides, makeEdge, nearestNode, neighbourInDirection, nodeAt, type Direction } from './connect.ts';
import { addEdges, addNodes, newId, nodeBox } from './doc-ops.ts';
import { edgeGeometry, nearestSide, sideAnchor } from './edges.ts';
import { containsPoint, NEW_SIZE, snap, type Box, type Point } from './geometry.ts';
import type { CanvasStore } from './store.ts';
import type { Tool } from './Toolbar.tsx';
import { Signal } from './useCanvas.ts';
import { inCanvasScope } from './useCanvasKeys.ts';

/** A pointer drag that makes an arrow (from a dot) or moves one end of an arrow. */
export type ArrowDrag =
  | { kind: 'new'; pointerId: number; source: string; side: CanvasSide; start: Point; point: Point; target: string | null; toSide: CanvasSide | null; moved: boolean }
  | { kind: 'end'; pointerId: number; edge: string; end: 'from' | 'to'; start: Point; point: Point; target: string | null; toSide: CanvasSide | null; moved: boolean };

/** Connect from the selection bar or the C key: waiting for a target card. */
export interface PendingConnect {
  source: string;
  /** The card that Enter would connect to (keyboard), or the card under the pointer. */
  candidate: string | null;
  /** True once the pointer moved over the canvas: the line follows it. */
  pointer: boolean;
}

export interface EditingArrow {
  edge: string;
  /** Put the cursor in the label field (true when opened from the keyboard or a new arrow). */
  focus: boolean;
}

export class ArrowController {
  readonly drag = new Signal<ArrowDrag | null>(null);
  readonly pending = new Signal<PendingConnect | null>(null);
  /** World point of the pointer while a connection is pending. */
  readonly pointer = new Signal<Point | null>(null);
  /** Card under the pointer (its dots show). */
  readonly hover = new Signal<string | null>(null);
  readonly editing = new Signal<EditingArrow | null>(null);
  /** The arrow whose end is being dragged: the edge layer leaves it out. */
  readonly hidden = new Signal<string | null>(null);
}

export interface ArrowsApi {
  store: CanvasStore;
  viewport: RefObject<HTMLDivElement | null>;
  root: RefObject<HTMLDivElement | null>;
  clientToWorld: (x: number, y: number) => Point;
  /** Live nodes (with an in-progress resize applied). */
  getNodes: () => readonly CanvasNode[];
  /** Spoken name of a card, e.g. "Japanese listening rooms". */
  nodeName: (node: CanvasNode) => string;
  announce: (message: string) => void;
  getTool: () => Tool;
  /** True while something modal is open (the conflict dialog). */
  blocked: () => boolean;
  /** A new text card was made by dropping an arrow on empty canvas: start editing it if possible. */
  editNode?: (id: string) => void;
}

const MOVE_THRESHOLD = 4;
const ARROW_KEYS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** The side of a card an arrow enters when it arrives travelling from `from` to `to`. */
function entrySide(from: Point, to: Point): CanvasSide {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'left' : 'right';
  return dy >= 0 ? 'top' : 'bottom';
}

/** A box of `size` placed so the middle of `side` sits on `at`, snapped to the grid. */
function boxWithSideAt(at: Point, side: CanvasSide, size: { width: number; height: number }): Box {
  const { width, height } = size;
  let x = at[0] - width / 2;
  let y = at[1] - height / 2;
  if (side === 'left') x = at[0];
  if (side === 'right') x = at[0] - width;
  if (side === 'top') y = at[1];
  if (side === 'bottom') y = at[1] - height;
  return { x: snap(x), y: snap(y), width, height };
}

export function useArrows(apiValue: ArrowsApi) {
  const api = useRef(apiValue);
  api.current = apiValue;
  const [ctl] = useState(() => new ArrowController());

  const nodeById = (id: string | null) => (id ? (api.current.getNodes().find((n) => n.id === id) ?? null) : null);
  const name = (id: string) => {
    const n = nodeById(id);
    return n ? api.current.nodeName(n) : 'the card';
  };
  const focusCanvas = () => api.current.viewport.current?.focus({ preventScroll: true });

  // ------------------------------------------------------------------ editor
  const openEditor = useCallback(
    (edge: string, focus = true) => {
      ctl.editing.set({ edge, focus });
      api.current.store.selectEdges([edge]);
    },
    [ctl],
  );
  const closeEditor = useCallback(
    (refocus = true) => {
      const wasOpen = !!ctl.editing.get();
      ctl.editing.set(null);
      // Focus goes back to the canvas unless it already moved somewhere else on purpose.
      if (refocus && (wasOpen || !document.activeElement || document.activeElement === document.body)) focusCanvas();
    },
    [ctl],
  );

  /** Add an arrow (one undoable step), select it and open the label field. */
  const connect = useCallback(
    (source: string, target: string, fromSide: CanvasSide, toSide: CanvasSide) => {
      const a = api.current;
      if (source === target) {
        a.announce('An arrow cannot connect a card to itself');
        return;
      }
      const edge = makeEdge(source, fromSide, target, toSide);
      if (!a.store.addEdges('Connect cards', [edge])) return;
      a.announce(`Connected ${name(source)} to ${name(target)}. Type a label, or press Enter to skip.`);
      openEditor(edge.id, true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openEditor],
  );

  // ------------------------------------------------------------------ pending connect (selection bar, C key)
  const cancelPending = useCallback(
    (say = true) => {
      if (!ctl.pending.get()) return false;
      ctl.pending.set(null);
      ctl.pointer.set(null);
      if (say) api.current.announce('Connection cancelled');
      return true;
    },
    [ctl],
  );

  const startConnect = useCallback(
    (source: string) => {
      const node = nodeById(source);
      if (!node) return;
      closeEditor(false);
      const candidate = nearestNode(api.current.getNodes(), nodeBox(node), new Set([source]));
      ctl.pending.set({ source, candidate: candidate?.id ?? null, pointer: false });
      focusCanvas();
      api.current.announce(
        candidate
          ? `Connecting from ${name(source)}. Arrow keys choose a card, Enter connects, Escape cancels. ${name(candidate.id)}`
          : `Connecting from ${name(source)}. Click a card to connect, or press Escape to cancel.`,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closeEditor, ctl],
  );

  const finishPending = (target: string, point?: Point) => {
    const p = ctl.pending.get();
    if (!p) return;
    const source = nodeById(p.source);
    const to = nodeById(target);
    cancelPending(false);
    if (!source || !to) return;
    const [fromSide, toSide] = connectSides(nodeBox(source), nodeBox(to), { point });
    connect(source.id, to.id, fromSide, toSide);
  };

  // ------------------------------------------------------------------ pointer drags (dots and arrow ends)
  const dragCleanup = useRef<(() => void) | null>(null);

  const endDrag = useCallback(() => {
    dragCleanup.current?.();
    dragCleanup.current = null;
    ctl.drag.set(null);
    ctl.hidden.set(null);
  }, [ctl]);

  const finishDrag = (d: ArrowDrag, overControl: boolean) => {
    const a = api.current;
    const store = a.store;
    if (d.kind === 'end') {
      if (!d.moved || overControl) return;
      const edge = store.doc.edges.find((e) => e.id === d.edge);
      if (!edge) return;
      const other = d.end === 'from' ? edge.toNode : edge.fromNode;
      if (!d.target || !d.toSide) {
        if (nodeAt(a.getNodes(), d.point)?.id === other) a.announce('An arrow cannot connect a card to itself');
        return;
      }
      const patch = d.end === 'from' ? { fromNode: d.target, fromSide: d.toSide } : { toNode: d.target, toSide: d.toSide };
      if (store.updateEdges('Re-attach arrow', { [d.edge]: patch })) a.announce(`Re-attached the arrow to ${name(d.target)}`);
      return;
    }
    if (!d.moved) {
      // A click on a dot: wait for a click on the target card instead.
      startConnect(d.source);
      return;
    }
    if (overControl) return;
    if (d.target && d.toSide) {
      connect(d.source, d.target, d.side, d.toSide);
      return;
    }
    const source = nodeById(d.source);
    if (!source || containsPoint(nodeBox(source), d.point)) return; // released on the card it started from
    // Empty canvas: a new text card there, already connected.
    const toSide = entrySide(d.start, d.point);
    const box = boxWithSideAt(d.point, toSide, NEW_SIZE.text);
    const node: CanvasTextNode = { id: newId(), type: 'text', text: '', ...box };
    const edge = makeEdge(d.source, d.side, node.id, toSide);
    store.commit('Add connected card', (doc) => addEdges(addNodes(doc, [node]), [edge]), { select: [node.id] });
    a.announce(`Added a text card connected to ${name(d.source)}`);
    a.editNode?.(node.id);
  };

  const beginDrag = (e: ReactPointerEvent, initial: ArrowDrag) => {
    e.stopPropagation();
    e.preventDefault();
    endDrag();
    cancelPending(false);
    closeEditor(false);
    ctl.drag.set(initial);
    if (initial.kind === 'end') ctl.hidden.set(initial.edge);
    const startClient: Point = [e.clientX, e.clientY];
    const touch = e.pointerType === 'touch';
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== initial.pointerId) return;
      const d = ctl.drag.get();
      if (!d) return;
      const far = Math.hypot(ev.clientX - startClient[0], ev.clientY - startClient[1]) >= (touch ? 8 : MOVE_THRESHOLD);
      const moved = d.moved || far;
      const point = api.current.clientToWorld(ev.clientX, ev.clientY);
      let exclude: string | undefined;
      if (d.kind === 'new') exclude = d.source;
      else {
        const edge = api.current.store.doc.edges.find((x) => x.id === d.edge);
        exclude = d.end === 'from' ? edge?.toNode : edge?.fromNode;
      }
      // The card the arrow would join; none over the card at its other end (no self-loops).
      const hit = moved ? nodeAt(api.current.getNodes(), point) : null;
      const target = hit && hit.id !== exclude ? hit : null;
      ctl.drag.set({ ...d, point, moved, target: target?.id ?? null, toSide: target ? nearestSide(nodeBox(target), point) : null });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== initial.pointerId) return;
      const d = ctl.drag.get();
      const overControl = ev.target instanceof Element && !!ev.target.closest('[data-canvas-control], [role="dialog"]');
      endDrag();
      if (d) finishDrag(d, overControl);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === initial.pointerId) endDrag();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    dragCleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  };

  /** Pointer down on a connection dot. */
  const beginDotDrag = (e: ReactPointerEvent, source: string, side: CanvasSide) => {
    if (e.button !== 0) return;
    const node = nodeById(source);
    if (!node) return;
    const start = sideAnchor(nodeBox(node), side);
    beginDrag(e, { kind: 'new', pointerId: e.pointerId, source, side, start, point: start, target: null, toSide: null, moved: false });
  };

  /** Pointer down on the start or end handle of the selected arrow. */
  const beginEndDrag = (e: ReactPointerEvent, edgeId: string, end: 'from' | 'to') => {
    if (e.button !== 0) return;
    const edge = api.current.store.doc.edges.find((x) => x.id === edgeId);
    const from = nodeById(edge?.fromNode ?? null);
    const to = nodeById(edge?.toNode ?? null);
    if (!edge || !from || !to) return;
    const g = edgeGeometry(nodeBox(from), nodeBox(to), edge.fromSide, edge.toSide);
    const start = end === 'from' ? g.start : g.end;
    beginDrag(e, { kind: 'end', pointerId: e.pointerId, edge: edgeId, end, start, point: start, target: null, toSide: null, moved: false });
  };

  useEffect(() => () => dragCleanup.current?.(), []);

  // ------------------------------------------------------------------ viewport listeners
  useEffect(() => {
    const el = api.current.viewport.current;
    if (!el) return;
    // Hover: the card under the pointer, or the card whose dot is under it.
    const hoverMove = (e: PointerEvent) => {
      const t = e.target as Element | null;
      const dot = t?.closest<HTMLElement>('[data-dot-node]');
      const node = t?.closest<HTMLElement>('[data-node-id]');
      const id = e.pointerType === 'touch' ? null : (dot?.dataset.dotNode ?? node?.dataset.nodeId ?? null);
      if (ctl.hover.get() !== id) ctl.hover.set(id);
      const p = ctl.pending.get();
      if (p) {
        const point = api.current.clientToWorld(e.clientX, e.clientY);
        ctl.pointer.set(point);
        const hit = nodeAt(api.current.getNodes(), point)?.id ?? null;
        const target = hit === p.source ? null : hit;
        if (target !== p.candidate || !p.pointer) ctl.pending.set({ ...p, candidate: target, pointer: true });
      }
    };
    const leave = () => ctl.hover.set(null);
    // While a connection is pending, a click picks the target (or cancels on empty canvas).
    const down = (e: PointerEvent) => {
      const p = ctl.pending.get();
      if (!p || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const point = api.current.clientToWorld(e.clientX, e.clientY);
      const hit = nodeAt(api.current.getNodes(), point);
      if (hit?.id === p.source) api.current.announce('An arrow cannot connect a card to itself');
      else if (hit) finishPending(hit.id, point);
      else cancelPending();
    };
    const dblclick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest('[data-node-id]')) return;
      const edge = t.closest<SVGElement>('[data-edge-id]');
      if (edge?.dataset.edgeId) openEditor(edge.dataset.edgeId, true);
    };
    el.addEventListener('pointermove', hoverMove);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('dblclick', dblclick);
    return () => {
      el.removeEventListener('pointermove', hoverMove);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('dblclick', dblclick);
    };
    // The handlers read everything through `api` and the controller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl]);

  // ------------------------------------------------------------------ keys (capture phase, before useCanvasKeys)
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      const a = api.current;
      if (e.defaultPrevented || !inCanvasScope(e, a.root.current, a.blocked())) return;
      const mod = e.metaKey || e.ctrlKey || e.altKey;
      if (ctl.drag.get()) {
        if (e.key === 'Escape') {
          e.preventDefault();
          endDrag();
          a.announce('Connection cancelled');
        }
        return;
      }
      const p = ctl.pending.get();
      if (p) {
        if (e.key === 'Escape') {
          e.preventDefault();
          cancelPending();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (p.candidate) finishPending(p.candidate);
          else a.announce('Choose a card with the arrow keys first');
          return;
        }
        const dir = ARROW_KEYS[e.key];
        if (dir && !mod) {
          e.preventDefault();
          const nodes = a.getNodes();
          const from = nodeById(p.candidate ?? p.source);
          if (!from) return;
          const next = neighbourInDirection(nodes, nodeBox(from), dir, new Set([p.source, from.id]));
          if (next) {
            ctl.pending.set({ ...p, candidate: next.id, pointer: false });
            a.announce(name(next.id));
          } else a.announce(`No card ${dir === 'up' || dir === 'down' ? dir : `to the ${dir}`}`);
          return;
        }
        // Other keys (undo, zoom, Tab) behave as usual; the connection stays pending.
        return;
      }
      if (mod || e.shiftKey) return;
      const store = a.store;
      if (e.key.toLowerCase() === 'c' && store.selection.size === 1 && a.getTool() === 'select') {
        e.preventDefault();
        startConnect([...store.selection][0]);
        return;
      }
      if (e.key === 'Enter' && store.edgeSelection.size === 1 && store.selection.size === 0) {
        if (e.target instanceof Element && e.target.closest('button, a[href], [role="menuitem"]')) return;
        e.preventDefault();
        openEditor([...store.edgeSelection][0], true);
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl]);

  // Selection moved away from the arrow being edited (or it was removed): close the editor.
  useEffect(
    () =>
      api.current.store.subscribe(() => {
        const ed = ctl.editing.get();
        if (!ed) return;
        const s = api.current.store;
        if (!s.doc.edges.some((e) => e.id === ed.edge) || !s.edgeSelection.has(ed.edge) || s.selection.size) ctl.editing.set(null);
      }),
    [ctl],
  );

  return { controller: ctl, startConnect, cancelPending, openEditor, closeEditor, beginDotDrag, beginEndDrag };
}

export type ArrowTools = ReturnType<typeof useArrows>;
