import { useEffect, useRef } from 'react';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { COLORS, kindOf, type Color } from '@cabinet/core/kinds';
import { subscribeTheme } from '../lib/theme.ts';
import type { ItemSummary } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import type { GraphData } from './graph-data.ts';

export type { GraphData };

interface N extends SimulationNodeDatum {
  id: string;
  item: ItemSummary;
  r: number;
  color: Color;
}
type L = SimulationLinkDatum<N> & { kind: string };

const INKS = ['--color-ink', '--color-ink-soft', '--color-paper', '--color-rule-strong'] as const;

/** The colours as they are now: the text and line tones, and one for each colour a kind can have. */
function readColors(el: HTMLElement) {
  const style = getComputedStyle(el);
  const probe = document.createElement('i');
  probe.hidden = true;
  el.parentElement!.append(probe);
  const kinds = Object.fromEntries(
    COLORS.map((c) => {
      probe.className = `c-${c}`;
      return [c, getComputedStyle(probe).getPropertyValue('--c').trim()];
    }),
  ) as Record<Color, string>;
  probe.remove();
  return { kinds, ...(Object.fromEntries(INKS.map((t) => [t, style.getPropertyValue(t).trim()])) as Record<(typeof INKS)[number], string>) };
}

/**
 * What is connected to what, drawn on a canvas and pulled into place by springs. Each dot has the
 * colour of its kind. Positions stay across data updates, so opening up a dot grows the graph
 * outward instead of reshuffling it.
 */
export function GraphCanvas({
  data,
  height = 520,
  onSelect,
  onOpen,
  labels = true,
  selected,
  framed = false,
}: {
  data: GraphData | undefined;
  /** In pixels, or as tall as what it is in. */
  height?: number | 'fill';
  onSelect?: (id: string) => void;
  onOpen?: (id: string) => void;
  labels?: boolean;
  selected?: string;
  /** A heading and the picked dot lie over it, so the graph keeps clear of them while it fits itself. */
  framed?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const view = useRef({ x: 0, y: 0, k: 1 });
  const userMoved = useRef(false);
  const cbs = useRef({ onSelect, onOpen });
  cbs.current = { onSelect, onOpen };
  const kinds = useKinds();

  useEffect(() => {
    const el = canvas.current;
    if (!el || !data) return;
    const ctx = el.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    let width = el.clientWidth;
    let tall = el.clientHeight;
    const resize = () => {
      width = el.clientWidth;
      tall = el.clientHeight;
      el.width = width * dpr;
      el.height = tall * dpr;
    };
    resize();
    const degree = new Map<string, number>();
    for (const e of data.edges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
    }
    const nodes: N[] = data.nodes.map((item) => {
      const p = positions.current.get(item.id);
      return {
        id: item.id,
        item,
        color: kindOf(item, kinds).color,
        r: item.id === data.center ? 9 : 4.5 + Math.min(5, Math.sqrt(degree.get(item.id) ?? 0) * 1.4),
        x: p?.x ?? (Math.random() - 0.5) * 60,
        y: p?.y ?? (Math.random() - 0.5) * 60,
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const links: L[] = data.edges.filter((e) => byId.has(e.source) && byId.has(e.target)).map((e) => ({ source: e.source, target: e.target, kind: e.kind }));
    const centerNode = byId.get(data.center);
    if (centerNode && !positions.current.has(data.center)) {
      centerNode.fx = 0;
      centerNode.fy = 0;
    }
    let hover: N | null = null;
    /** Names are drawn for the busiest dots first, where there is room. */
    const byWeight = [...nodes].sort((a, b) => b.r - a.r);
    /** Dots keep a size you can hit when the view is far out. */
    const radius = (n: N) => n.r * Math.max(1, 0.8 / view.current.k);
    /** Keep everything in view while it settles, until the user moves something. */
    const fit = () => {
      if (userMoved.current || !nodes.length) return;
      const xs = nodes.map((n) => n.x!);
      const ys = nodes.map((n) => n.y!);
      const pad = labels ? Math.min(72, width * 0.13) : 24;
      // On a phone the picked dot's card is as wide as the graph.
      const [above, below] = framed ? (width < 560 ? [60, 190] : [44, 24]) : [0, 0];
      const w = Math.max(1, Math.max(...xs) - Math.min(...xs));
      const h = Math.max(1, Math.max(...ys) - Math.min(...ys));
      const k = Math.max(0.3, Math.min(1.6, Math.min((width - pad * 2) / w, (tall - above - below - pad * 2) / h)));
      view.current = { k, x: -((Math.max(...xs) + Math.min(...xs)) / 2) * k, y: (above - below) / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k };
    };

    let colors = readColors(el);
    const draw = () => {
      const { x: tx, y: ty, k } = view.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, tall);
      ctx.translate(width / 2 + tx, tall / 2 + ty);
      ctx.scale(k, k);
      for (const l of links) {
        const s = l.source as N;
        const t = l.target as N;
        ctx.beginPath();
        ctx.moveTo(s.x!, s.y!);
        ctx.lineTo(t.x!, t.y!);
        ctx.strokeStyle = colors['--color-ink'];
        ctx.globalAlpha = l.kind === 'material' ? 0.42 : 0.18;
        ctx.lineWidth = 1.2 / k;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (const n of nodes) {
        ctx.beginPath();
        ctx.arc(n.x!, n.y!, radius(n), 0, Math.PI * 2);
        const c = colors.kinds[n.color];
        // A wash of its colour; the one in the middle is full.
        ctx.fillStyle = colors['--color-paper'];
        ctx.fill();
        ctx.fillStyle = c;
        ctx.globalAlpha = n.id === data.center ? 1 : 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.4 / k;
        ctx.strokeStyle = c;
        ctx.stroke();
        if (n.id === selected) {
          ctx.beginPath();
          ctx.arc(n.x!, n.y!, radius(n) + 3.5 / k, 0, Math.PI * 2);
          ctx.lineWidth = 2 / k;
          ctx.strokeStyle = colors['--color-ink'];
          ctx.stroke();
        }
      }
      if (labels) {
        ctx.textAlign = 'center';
        const marked = (n: N) => n.id === data.center || n === hover || n.id === selected;
        const taken: Array<[x: number, y: number, w: number]> = [];
        const line = 15 / k;
        for (const n of [...byWeight.filter(marked), ...byWeight.filter((n) => !marked(n))]) {
          const label = n.item.title.length > 34 ? n.item.title.slice(0, 32) + '…' : n.item.title;
          ctx.font = `${n.id === data.center ? 600 : 400} ${11.5 / k}px "Libre Franklin Variable", system-ui, sans-serif`;
          const w = ctx.measureText(label).width + 4 / k;
          const x = n.x! - w / 2;
          const y = n.y! + radius(n) + 3 / k;
          if (!marked(n) && taken.some(([tx, ty, tw]) => x < tx + tw && tx < x + w && Math.abs(y - ty) < line)) continue;
          taken.push([x, y, w]);
          ctx.fillStyle = colors['--color-paper'];
          ctx.globalAlpha = 0.86;
          ctx.fillRect(x, y, w, line);
          ctx.globalAlpha = 1;
          ctx.fillStyle = colors[marked(n) ? '--color-ink' : '--color-ink-soft'];
          ctx.fillText(label, n.x!, y + 11 / k);
        }
      }
    };

    // Test hook: screen position of a node by id.
    (window as any).__cabinetGraph = {
      nodes: () => nodes.map((n) => n.id),
      screen: (id: string) => {
        const n = byId.get(id);
        if (!n) return null;
        const rect = el.getBoundingClientRect();
        const { x: tx, y: ty, k } = view.current;
        return { x: rect.left + width / 2 + tx + n.x! * k, y: rect.top + tall / 2 + ty + n.y! * k };
      },
    };
    const sim = forceSimulation<N>(nodes)
      .force('link', forceLink<N, L>(links).id((d) => d.id).distance(labels ? (nodes.length > 60 ? 70 : 125) : 50).strength(0.5))
      .force('charge', forceManyBody().strength(labels ? (nodes.length > 60 ? -200 : -520) : -160))
      .force('collide', forceCollide<N>().radius((d) => d.r + (labels ? 30 : 8)))
      .force('center', forceCenter(0, 0).strength(0.05))
      // Dots without any connection would drift away for ever.
      .force('x', forceX<N>(0).strength(0.06))
      .force('y', forceY<N>(0).strength(0.09))
      .alpha(positions.current.size ? 0.4 : 1)
      .on('tick', () => {
        for (const n of nodes) positions.current.set(n.id, { x: n.x!, y: n.y! });
        fit();
        draw();
      });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      sim.stop();
      for (let i = 0; i < 200; i++) sim.tick();
      fit();
      draw();
    }

    const toWorld = (ev: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect();
      const { x: tx, y: ty, k } = view.current;
      return { x: (ev.clientX - rect.left - width / 2 - tx) / k, y: (ev.clientY - rect.top - tall / 2 - ty) / k };
    };
    const hit = (ev: { clientX: number; clientY: number }) => {
      const p = toWorld(ev);
      let best: N | null = null;
      let bestD = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y);
        if (d < radius(n) + 6 / view.current.k && d < bestD) {
          best = n;
          bestD = d;
        }
      }
      return best;
    };
    let drag: { node: N | null; startX: number; startY: number; moved: boolean; vx: number; vy: number } | null = null;
    const down = (ev: PointerEvent) => {
      const n = hit(ev);
      drag = { node: n, startX: ev.clientX, startY: ev.clientY, moved: false, vx: view.current.x, vy: view.current.y };
      el.setPointerCapture(ev.pointerId);
    };
    const move = (ev: PointerEvent) => {
      if (!drag) {
        const n = hit(ev);
        if (n !== hover) {
          hover = n;
          el.style.cursor = n ? 'pointer' : 'grab';
          el.title = n ? n.item.title : '';
          draw();
        }
        return;
      }
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      userMoved.current = true;
      if (drag.node) {
        const p = toWorld(ev);
        drag.node.fx = p.x;
        drag.node.fy = p.y;
        sim.alphaTarget(0.2).restart();
      } else {
        view.current.x = drag.vx + dx;
        view.current.y = drag.vy + dy;
        draw();
      }
    };
    const up = (ev: PointerEvent) => {
      if (drag?.node) {
        if (drag.node.id !== data.center) {
          drag.node.fx = null;
          drag.node.fy = null;
        }
        sim.alphaTarget(0);
        if (!drag.moved) cbs.current.onSelect?.(drag.node.id);
      }
      drag = null;
      el.releasePointerCapture(ev.pointerId);
    };
    const dbl = (ev: MouseEvent) => {
      const n = hit(ev);
      if (n) cbs.current.onOpen?.(n.id);
    };
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const k = Math.max(0.3, Math.min(3, view.current.k * (ev.deltaY < 0 ? 1.1 : 0.9)));
      view.current.k = k;
      userMoved.current = true;
      draw();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('dblclick', dbl);
    el.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(() => {
      resize();
      fit();
      draw();
    });
    ro.observe(el);
    const unsubscribe = subscribeTheme(() => {
      colors = readColors(el);
      draw();
    });
    return () => {
      unsubscribe();
      sim.stop();
      ro.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('dblclick', dbl);
      el.removeEventListener('wheel', wheel);
    };
  }, [data, height, kinds, labels, selected, framed]);

  return (
    <canvas
      ref={canvas}
      style={{ width: '100%', height: height === 'fill' ? '100%' : height, touchAction: 'none', cursor: 'grab' }}
      className="block"
      role="img"
      aria-label={data ? `Graph of ${data.nodes.length} connected items` : 'Graph'}
      data-testid="graph-canvas"
      data-nodes={data?.nodes.length ?? 0}
    />
  );
}
