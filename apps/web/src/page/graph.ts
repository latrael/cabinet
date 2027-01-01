// Where each name goes in the small drawing of what a page is connected to. Pure, so it can be tested.
import type { ItemSummary } from '../lib/api.ts';

export interface GraphData {
  center: string;
  nodes: ItemSummary[];
  edges: Array<{ source: string; target: string }>;
}

/** The page itself, what it is linked with, and what those are linked with. */
export type Step = 0 | 1 | 2;
export interface Spot {
  item: ItemSummary;
  step: Step;
  x: number;
  y: number;
}

export const SIZE = { width: 280, height: 380 };
export const RADIUS = [11, 7.5, 5] as const;
const NEAR = 10;
const FAR = 12;
const LETTERS = [24, 17, 15] as const;

export const cut = (name: string, step: Step) => (name.length > LETTERS[step] ? `${name.slice(0, LETTERS[step] - 1).trimEnd()}…` : name);

/** The most connected ones that fit, one and two steps away. `all`: how many are one step away. */
export function choose({ center, nodes, edges }: GraphData): { picked: Array<{ item: ItemSummary; step: Step }>; lines: Array<[string, string]>; all: number } {
  const next = new Map<string, Set<string>>();
  for (const { source, target } of edges) {
    if (source === target) continue;
    next.set(source, (next.get(source) ?? new Set()).add(target));
    next.set(target, (next.get(target) ?? new Set()).add(source));
  }
  const links = (id: string) => next.get(id)?.size ?? 0;
  const most = (a: ItemSummary, b: ItemSummary) => links(b.id) - links(a.id) || a.title.localeCompare(b.title);
  const me = nodes.find((n) => n.id === center);
  if (!me) return { picked: [], lines: [], all: 0 };
  const direct = nodes.filter((n) => n.id !== center && next.get(center)?.has(n.id)).sort(most);
  const near = direct.slice(0, NEAR);
  const beyond = nodes.filter((n) => n.id !== center && !direct.includes(n) && near.some((x) => next.get(x.id)?.has(n.id))).sort(most);
  const picked = [{ item: me, step: 0 as Step }, ...near.map((item) => ({ item, step: 1 as Step })), ...beyond.slice(0, FAR).map((item) => ({ item, step: 2 as Step }))];
  const shown = new Set(picked.map((p) => p.item.id));
  const lines = new Map<string, [string, string]>();
  for (const { source, target } of edges) if (source !== target && shown.has(source) && shown.has(target)) lines.set([source, target].sort().join(' '), [source, target]);
  return { picked, lines: [...lines.values()], all: direct.length };
}

/** The room a dot takes with its name under it, from the dot's middle. */
export const room = (name: string, step: Step) => ({ side: Math.max(RADIUS[step], cut(name, step).length * 2.75) + 3, up: RADIUS[step] + 3, down: RADIUS[step] + 16 });

/** Puts the page in the middle and the others around it, near what they are linked to, no name over another. */
export function place(picked: Array<{ item: ItemSummary; step: Step }>, lines: Array<[string, string]>, name: (item: ItemSummary) => string): Spot[] {
  const { width: W, height: H } = SIZE;
  const near = picked.filter((p) => p.step === 1);
  const angle = new Map(near.map((p, i) => [p.item.id, (i / near.length) * Math.PI * 2 - Math.PI / 2]));
  const spots: Spot[] = picked.map((p, i) => {
    if (p.step === 0) return { ...p, x: W / 2, y: H / 2 };
    const own = angle.get(p.item.id);
    const from = own ?? angle.get(lines.find(([a, b]) => (a === p.item.id && angle.has(b)) || (b === p.item.id && angle.has(a)))?.find((id) => id !== p.item.id) ?? '') ?? i;
    // A little to the side of what it hangs on, so two don't start in the same place.
    const at = own ?? from + ((i % 5) - 2) * 0.22;
    const far = p.step === 1 ? 0.3 : 0.45;
    return { ...p, x: W / 2 + Math.cos(at) * W * far, y: H / 2 + Math.sin(at) * H * far };
  });
  const index = new Map(spots.map((s, i) => [s.item.id, i]));
  const rooms = spots.map((s) => room(name(s.item), s.step));
  const inside = rooms.map((r) => ({ x: [r.side, W - r.side], y: [r.up, H - r.down] }));
  const ROUNDS = 400;
  for (let round = 0; round < ROUNDS; round++) {
    // What is linked comes closer, less and less.
    const pull = 0.05 * (1 - round / ROUNDS);
    for (const [a, b] of lines) {
      const s = spots[index.get(a)!];
      const t = spots[index.get(b)!];
      const [dx, dy] = [t.x - s.x, t.y - s.y];
      const d = Math.hypot(dx, dy) || 1;
      const by = ((d - 72) / d) * pull;
      if (s.step) Object.assign(s, { x: s.x + dx * by, y: s.y + dy * by });
      if (t.step) Object.assign(t, { x: t.x - dx * by, y: t.y - dy * by });
    }
    // Names that overlap move apart, the shorter way unless the edge is in the way. The page itself stays in the middle.
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const [s, t, r, q] = [spots[i], spots[j], rooms[i], rooms[j]];
        const over = { x: r.side + q.side - Math.abs(t.x - s.x), y: t.y >= s.y ? r.down + q.up - (t.y - s.y) : q.down + r.up - (s.y - t.y) };
        if (over.x <= 0 || over.y <= 0) continue;
        const moves = (axis: 'x' | 'y') => {
          const by = over[axis] * (t[axis] >= s[axis] ? 1 : -1);
          return s.step ? [s[axis] - by / 2, t[axis] + by / 2] : [s[axis], t[axis] + by];
        };
        const fits = (axis: 'x' | 'y') => {
          const [a, b] = moves(axis);
          return (!!s.step && a >= inside[i][axis][0] && a <= inside[i][axis][1]) || (b >= inside[j][axis][0] && b <= inside[j][axis][1]);
        };
        const [short, long] = over.x < over.y ? (['x', 'y'] as const) : (['y', 'x'] as const);
        const axis = fits(short) || !fits(long) ? short : long;
        [s[axis], t[axis]] = moves(axis);
      }
    }
    spots.forEach((s, i) => {
      if (!s.step) return;
      s.x = Math.max(inside[i].x[0], Math.min(inside[i].x[1], s.x));
      s.y = Math.max(inside[i].y[0], Math.min(inside[i].y[1], s.y));
    });
  }
  return spots;
}
