import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardPoint } from '@cabinet/core/types';
import { CARD_HEIGHT, CARD_WIDTH, PILE_WIDTH, type BoardLayout } from './project-board.ts';

interface Camera { x: number; y: number; scale: number }
const DEFAULT_CAMERA: Camera = { x: 0, y: 0, scale: 1 };
const cameras = new Map<string, Camera>();

function zoomAt(camera: Camera, scale: number, [x, y]: BoardPoint): Camera {
  const nextScale = Math.max(0.12, Math.min(3, scale));
  const ratio = nextScale / camera.scale;
  return { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, scale: nextScale };
}

export function useBoardCamera(id: string, layout: BoardLayout) {
  const viewport = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState(() => cameras.get(id) ?? DEFAULT_CAMERA);
  const firstFit = useRef(!cameras.has(id));

  const fit = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    const boxes = [
      ...layout.piles.map(({ point, height }) => ({ point, width: PILE_WIDTH, height })),
      ...[...layout.cards, ...layout.notes].map(({ point }) => ({ point, width: CARD_WIDTH, height: CARD_HEIGHT })),
    ];
    const left = Math.min(...boxes.map((box) => box.point[0]));
    const top = Math.min(...boxes.map((box) => box.point[1]));
    const width = Math.max(...boxes.map((box) => box.point[0] + box.width)) - left;
    const height = Math.max(...boxes.map((box) => box.point[1] + box.height)) - top;
    const scale = Math.max(0.12, Math.min(1, (el.clientWidth - 48) / width, (el.clientHeight - 48) / height));
    setCamera({ x: (el.clientWidth - width * scale) / 2 - left * scale, y: (el.clientHeight - height * scale) / 2 - top * scale, scale });
  }, [layout]);

  useLayoutEffect(() => {
    if (!firstFit.current) return;
    firstFit.current = false;
    fit();
  }, [fit]);
  useEffect(() => {
    // Keep the viewport when opening a card and returning through history.
    cameras.delete(id);
    cameras.set(id, camera);
    if (cameras.size > 40) cameras.delete(cameras.keys().next().value!);
  }, [id, camera]);

  const center = useCallback((): BoardPoint => {
    const el = viewport.current;
    return [(el?.clientWidth ?? 0) / 2, (el?.clientHeight ?? 0) / 2];
  }, []);
  const zoom = useCallback((action: 'in' | 'out' | 'reset') => {
    setCamera((value) => zoomAt(value, action === 'reset' ? 1 : value.scale * (action === 'in' ? 1.25 : 0.8), center()));
  }, [center]);
  const pan = (x: number, y: number) => setCamera((c) => ({ ...c, x, y }));
  const world = ([x, y]: BoardPoint): BoardPoint => [(x - camera.x) / camera.scale, (y - camera.y) / camera.scale];
  const clientToWorld = (x: number, y: number): BoardPoint => {
    const bounds = viewport.current?.getBoundingClientRect();
    return world([x - (bounds?.left ?? 0), y - (bounds?.top ?? 0)]);
  };

  const reveal = ([x, y]: BoardPoint, width = CARD_WIDTH, height = CARD_HEIGHT) => {
    const el = viewport.current;
    if (!el) return;
    setCamera((c) => {
      const pad = 14;
      const left = c.x + x * c.scale;
      const top = c.y + y * c.scale;
      const right = left + width * c.scale;
      const bottom = top + height * c.scale;
      const dx = left < pad ? pad - left : Math.min(0, el.clientWidth - pad - right);
      const dy = top < pad ? pad - top : Math.min(0, el.clientHeight - pad - bottom);
      return dx || dy ? { ...c, x: c.x + dx, y: c.y + dy } : c;
    });
  };

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let previousPinch: number | null = null;
    const origin = (e: MouseEvent): BoardPoint => {
      const bounds = el.getBoundingClientRect();
      return Number.isFinite(e.clientX) ? [e.clientX - bounds.left, e.clientY - bounds.top] : center();
    };
    const wheel = (e: WheelEvent) => {
      const note = (e.target as Element | null)?.closest<HTMLElement>('.project-board-note-text');
      if (!e.ctrlKey && !e.metaKey && note && note.scrollHeight > note.clientHeight) return;
      e.preventDefault();
      if (previousPinch !== null) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) {
        const point = origin(e);
        setCamera((c) => zoomAt(c, c.scale * Math.exp(-e.deltaY * unit * 0.007), point));
      } else {
        setCamera((c) => ({ ...c, x: c.x - e.deltaX * unit, y: c.y - e.deltaY * unit }));
      }
    };
    // Safari and WKWebView expose trackpad pinch as GestureEvents.
    const gestureStart = (e: Event) => { e.preventDefault(); previousPinch = 1; };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      const scale = (e as MouseEvent & { scale: number }).scale;
      if (!Number.isFinite(scale) || scale <= 0) return;
      const ratio = scale / (previousPinch ?? 1);
      previousPinch = scale;
      const point = origin(e as MouseEvent);
      setCamera((c) => zoomAt(c, c.scale * ratio, point));
    };
    const gestureEnd = (e: Event) => { e.preventDefault(); previousPinch = null; };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', gestureStart);
    el.addEventListener('gesturechange', gestureChange);
    el.addEventListener('gestureend', gestureEnd);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', gestureStart);
      el.removeEventListener('gesturechange', gestureChange);
      el.removeEventListener('gestureend', gestureEnd);
    };
  }, [center]);

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      const action = e.key === '0' ? 'reset' : e.key === '-' ? 'out' : ['+', '='].includes(e.key) ? 'in' : null;
      if (!action) return;
      e.preventDefault();
      zoom(action);
    };
    const nativeZoom = (e: Event) => {
      const { detail } = e as CustomEvent;
      if (detail !== 'in' && detail !== 'out' && detail !== 'reset') return;
      e.preventDefault();
      zoom(detail);
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('cabinet:board-zoom', nativeZoom);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('cabinet:board-zoom', nativeZoom);
    };
  }, [zoom]);

  return { camera, viewport, center, clientToWorld, fit, pan, reveal, world, zoom };
}
