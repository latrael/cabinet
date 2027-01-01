// Pointer gestures on the canvas viewport: select, marquee, move (with snapping), resize,
// pan (Pan tool, Space, middle button, one finger) and two-finger pinch. Handled once on the
// viewport; nodes and handles are found through `data-node-id` and `data-handle`.

import { useCallback, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { zoomAt, type Camera } from '../lib/camera.ts';
import { cards, type CreateKind } from './commands.ts';
import { isGroup, nodeBox, withGroupContents } from './doc-ops.ts';
import { boxFromPoints, contains, intersects, minSize, resizeBox, snapDelta, type Box, type Handle, type Point, type Size } from './geometry.ts';
import type { CanvasStore } from './store.ts';
import type { Tool } from './Toolbar.tsx';
import type { Signal } from './useCanvas.ts';

export interface GestureApi {
  store: CanvasStore;
  viewport: RefObject<HTMLDivElement | null>;
  getCamera: () => Camera;
  setCamera: (c: Camera) => void;
  getTool: () => Tool;
  setTool: (t: Tool) => void;
  isSpaceHeld: () => boolean;
  /** World-space offset of the selection being dragged. */
  drag: Signal<Point>;
  setMoving: (ids: ReadonlySet<string> | null) => void;
  setResize: (r: { id: string; box: Box } | null) => void;
  /** Marquee in world coordinates. */
  setMarquee: (b: Box | null) => void;
  place: (kind: CreateKind, at: Point) => void;
  open: (id: string) => void;
  /** What ⇧-click does on a card: opens its item beside, or null when there is nothing to open. */
  besideOf: (id: string) => (() => void) | null;
  announce: (message: string) => void;
}

type Gesture =
  | { kind: 'pan'; id: number; start: Point; cam: Camera; moved: boolean }
  | { kind: 'pinch'; ids: [number, number]; startDist: number; startMid: Point; cam: Camera }
  | { kind: 'marquee'; id: number; start: Point; startWorld: Point; base: ReadonlySet<string>; moved: boolean }
  | { kind: 'move'; id: number; start: Point; ids: ReadonlySet<string>; anchor: { x: number; y: number }; delta: Point; moved: boolean; clicked: string; reselect: boolean; count: number; beside: (() => void) | null }
  | { kind: 'tap'; id: number; start: Point; node: string; cam: Camera }
  | { kind: 'resize'; id: number; start: Point; node: string; from: Box; handle: Handle; min: Size; box: Box; moved: boolean };

const MOVE_THRESHOLD = 4;

function groupTabAt(x: number, y: number): Element | null {
  return document.elementsFromPoint?.(x, y).find((el) => el.classList.contains('cv-group-label')) ?? null;
}

function isField(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('textarea, input, [contenteditable="true"]');
}
const TOUCH_THRESHOLD = 8;

export function useCanvasGestures(apiValue: GestureApi) {
  const api = useRef(apiValue);
  api.current = apiValue;
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { point: Point; touch: boolean }>());

  const local = (clientX: number, clientY: number): Point => {
    const r = api.current.viewport.current?.getBoundingClientRect();
    return [clientX - (r?.left ?? 0), clientY - (r?.top ?? 0)];
  };
  const toWorld = (clientX: number, clientY: number): Point => {
    const [x, y] = local(clientX, clientY);
    const c = api.current.getCamera();
    return [(x - c.x) / c.scale, (y - c.y) / c.scale];
  };

  const endVisuals = () => {
    const a = api.current;
    a.setMoving(null);
    a.drag.set([0, 0]);
    a.setResize(null);
    a.setMarquee(null);
  };

  /** Stop the current gesture without applying it (Esc, pointer cancel). Returns true if there was one. */
  const cancel = useCallback(() => {
    const g = gesture.current;
    if (!g) return false;
    gesture.current = null;
    if (g.kind === 'marquee') api.current.store.select(g.base);
    if (g.kind === 'pan' || g.kind === 'pinch' || g.kind === 'tap') api.current.setCamera(g.cam);
    endVisuals();
    return true;
  }, []);

  const startPinch = (e: ReactPointerEvent) => {
    const touches = [...pointers.current.entries()].filter(([, p]) => p.touch).slice(0, 2);
    if (touches.length < 2) return false;
    cancel();
    const [[ida, a], [idb, b]] = touches;
    const pa = local(...a.point);
    const pb = local(...b.point);
    gesture.current = { kind: 'pinch', ids: [ida, idb], startDist: Math.max(1, Math.hypot(pa[0] - pb[0], pa[1] - pb[1])), startMid: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2], cam: api.current.getCamera() };
    e.currentTarget.setPointerCapture(e.pointerId);
    return true;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Typing in a card edited in place: the textarea or name field keeps its own pointer behaviour.
    if (isField(e.target)) return;
    const a = api.current;
    const touch = e.pointerType === 'touch';
    pointers.current.set(e.pointerId, { point: [e.clientX, e.clientY], touch });
    if (touch && pointers.current.size >= 2 && startPinch(e)) return;
    if (gesture.current) {
      if (touch) return;
      cancel(); // a mouse gesture whose pointerup was lost (released outside the window)
    }
    if (e.button !== 0 && e.button !== 1) return;
    // A selected group's name tab sits under the top resize strip: the tab wins, so it can be dragged.
    const tab = (e.target as Element).closest('[data-handle="n"]') ? groupTabAt(e.clientX, e.clientY) : null;
    const target = tab ?? (e.target as Element);
    const start: Point = [e.clientX, e.clientY];

    if (e.button === 1 || a.getTool() === 'pan' || a.isSpaceHeld()) {
      e.preventDefault();
      gesture.current = { kind: 'pan', id: e.pointerId, start, cam: a.getCamera(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const handle = target.closest<HTMLElement>('[data-handle]');
    if (handle) {
      const node = a.store.doc.nodes.find((n) => n.id === handle.dataset.node);
      if (!node) return;
      const from = nodeBox(node);
      gesture.current = { kind: 'resize', id: e.pointerId, start, node: node.id, from, handle: handle.dataset.handle as Handle, min: minSize(node), box: from, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const tool = a.getTool();
    if (tool === 'text' || tool === 'plain' || tool === 'group') {
      a.place(tool, toWorld(e.clientX, e.clientY));
      a.setTool('select');
      return;
    }

    const edgeEl = target.closest<SVGElement>('[data-edge-id]');
    const nodeEl = target.closest<HTMLElement>('[data-node-id]');
    if (edgeEl && !nodeEl) {
      const id = edgeEl.dataset.edgeId!;
      a.store.selectEdges([id], e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace');
      return;
    }

    if (nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      const store = a.store;
      const wasSelected = store.selection.has(id);
      if (touch && !wasSelected) {
        gesture.current = { kind: 'tap', id: e.pointerId, start, node: id, cam: a.getCamera() };
        return;
      }
      // ⌘-click adds to the selection. So does ⇧-click, except on a library card: that opens it beside, as everywhere.
      const beside = e.shiftKey && !e.metaKey && !e.ctrlKey ? a.besideOf(id) : null;
      const more = !beside && (e.shiftKey || e.metaKey || e.ctrlKey);
      if (more) {
        store.select([id], 'toggle');
        if (!store.selection.has(id)) return;
      } else if (!wasSelected) store.select([id]);
      const node = store.doc.nodes.find((n) => n.id === id)!;
      const ids = withGroupContents(store.doc, store.selection);
      gesture.current = {
        kind: 'move',
        id: e.pointerId,
        start,
        ids,
        anchor: { x: node.x, y: node.y },
        delta: [0, 0],
        moved: false,
        clicked: id,
        reselect: wasSelected && !more && store.selection.size > 1,
        count: store.selection.size,
        beside,
      };
      return;
    }

    // Empty canvas: one finger pans; the mouse draws a marquee.
    if (touch) {
      gesture.current = { kind: 'pan', id: e.pointerId, start, cam: a.getCamera(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    if (!additive) a.store.clearSelection();
    gesture.current = { kind: 'marquee', id: e.pointerId, start, startWorld: toWorld(e.clientX, e.clientY), base: additive ? a.store.selection : new Set(), moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const tracked = pointers.current.get(e.pointerId);
    if (tracked) tracked.point = [e.clientX, e.clientY];
    const g = gesture.current;
    if (!g) return;
    const a = api.current;

    if (g.kind === 'pinch') {
      const pa = pointers.current.get(g.ids[0]);
      const pb = pointers.current.get(g.ids[1]);
      if (!pa || !pb) return;
      const la = local(...pa.point);
      const lb = local(...pb.point);
      const mid: Point = [(la[0] + lb[0]) / 2, (la[1] + lb[1]) / 2];
      const ratio = Math.hypot(la[0] - lb[0], la[1] - lb[1]) / g.startDist;
      const panned = { ...g.cam, x: g.cam.x + mid[0] - g.startMid[0], y: g.cam.y + mid[1] - g.startMid[1] };
      a.setCamera(zoomAt(panned, g.cam.scale * ratio, mid));
      return;
    }
    if (g.id !== e.pointerId) return;
    const dx = e.clientX - g.start[0];
    const dy = e.clientY - g.start[1];
    const far = Math.hypot(dx, dy) >= (e.pointerType === 'touch' ? TOUCH_THRESHOLD : MOVE_THRESHOLD);

    switch (g.kind) {
      case 'tap':
        if (far) gesture.current = { kind: 'pan', id: g.id, start: g.start, cam: g.cam, moved: true };
        return;
      case 'pan':
        if (!g.moved && !far) return;
        g.moved = true;
        a.setCamera({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy });
        return;
      case 'marquee': {
        if (!g.moved && !far) return;
        g.moved = true;
        const box = boxFromPoints(g.startWorld, toWorld(e.clientX, e.clientY));
        a.setMarquee(box);
        // Cards touched by the marquee; groups only when wholly inside it.
        const hits = a.store.doc.nodes.filter((n) => (isGroup(n) ? contains(box, nodeBox(n)) : intersects(box, nodeBox(n)))).map((n) => n.id);
        a.store.select([...g.base, ...hits]);
        return;
      }
      case 'move': {
        if (!g.moved && !far) return;
        if (!g.moved) {
          g.moved = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          a.setMoving(g.ids);
        }
        const scale = a.getCamera().scale;
        g.delta = snapDelta(g.anchor, dx / scale, dy / scale, e.altKey);
        a.drag.set(g.delta);
        return;
      }
      case 'resize': {
        g.moved = true;
        const scale = a.getCamera().scale;
        g.box = resizeBox(g.from, g.handle, dx / scale, dy / scale, g.min, e.altKey);
        a.setResize({ id: g.node, box: g.box });
        return;
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    const a = api.current;
    if (g.kind === 'pinch') {
      if (g.ids.includes(e.pointerId)) gesture.current = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    gesture.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    switch (g.kind) {
      case 'tap':
        a.store.select([g.node]);
        break;
      case 'move':
        if (g.moved && (g.delta[0] || g.delta[1])) {
          a.store.moveNodes(`Move ${cards(g.count)}`, g.ids, g.delta[0], g.delta[1]);
          a.announce(`Moved ${cards(g.count)}`);
        } else if (!g.moved) {
          if (g.reselect) a.store.select([g.clicked]);
          g.beside?.();
        }
        break;
      case 'resize':
        if (g.moved) {
          const { x, y, width, height } = g.box;
          if (a.store.updateNodes('Resize card', { [g.node]: { x, y, width, height } })) a.announce(`Resized to ${Math.round(width)} by ${Math.round(height)}`);
        }
        break;
    }
    endVisuals();
  };

  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g || (g.kind !== 'pinch' && g.id !== e.pointerId)) return;
    cancel();
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (isField(e.target)) return;
    const target = (e.target as Element).closest('[data-handle="n"]') ? (groupTabAt(e.clientX, e.clientY) ?? (e.target as Element)) : (e.target as Element);
    const node = target.closest<HTMLElement>('[data-node-id]');
    if (node) api.current.open(node.dataset.nodeId!);
  };

  return {
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDoubleClick },
    cancel,
    active: () => gesture.current !== null,
  };
}
