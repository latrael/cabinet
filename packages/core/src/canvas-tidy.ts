// Tidy up: lay a canvas out so its arrows are easy to follow. Pure module (no Node imports) so
// the server and the web app compute the same layout.
//
// Cards joined by arrows become a flow that reads left to right: each card sits one column to the
// right of the cards pointing at it, cards in a column are ordered so arrows cross as little as
// possible, and each card is pulled level with its neighbours so arrows run nearly straight.
// Cards with no arrows are placed by meaning when embedding vectors are given (next to the card
// they are closest to, or in clusters of their own), and by colour otherwise. Groups keep their
// cards: a group is laid out inside first, resized to fit, then placed like one big card.

import { canvasDisplayBox, isKnownCanvasNode, type CanvasDocument, type CanvasNode, type CanvasSide } from './canvas.ts';
import { facingSides, snapToGrid, unionBoxes, type Box } from './canvas-place.ts';

export interface TidyOptions {
  /**
   * Embedding vectors by node id (any length, normalised here). Used only to place cards with no
   * arrows. Nodes without one are placed by colour.
   */
  vectors?: ReadonlyMap<string, ArrayLike<number>>;
}

export interface TidyPlan {
  /** New geometry by node id. Width and height are given only for groups that were resized. */
  nodes: Record<string, { x: number; y: number; width?: number; height?: number }>;
  /** Sides each arrow leaves and enters, so lines run from one card's right side to the next card's left. */
  edges: Record<string, { fromSide: CanvasSide; toSide: CanvasSide }>;
  /** Flows: sets of cards joined by arrows. */
  flows: number;
  /** Cards with no arrows placed next to the card closest in meaning. */
  nearby: number;
  /** Clusters the remaining cards with no arrows were put in. */
  clusters: number;
}

/** Space between columns of a flow when no arrow has a label. Grows with the longest label. */
const COLUMN_GAP = 120;
const COLUMN_GAP_MAX = 320;
/** Space between cards in one column. */
const ROW_GAP = 48;
/** Space between flows and clusters. */
const BLOCK_GAP = 160;
/** Space between cards in a cluster of cards with no arrows. */
const CLUSTER_GAP = 24;
/** Space between a group's frame and the cards inside it. */
const GROUP_PADDING = 40;
/** Height reserved in a column for an arrow passing through it. */
const PASS_HEIGHT = 16;

interface Size {
  w: number;
  h: number;
}

type Pos = { x: number; y: number };

/** An arrow between two units of one container, with its longest label in characters. */
interface UnitEdge {
  from: string;
  to: string;
  label: number;
}

/** Node ids grouped by the group that holds them (null: the canvas itself), in document order. */
function containment(nodes: readonly CanvasNode[]) {
  const boxes = new Map(nodes.map((n) => [n.id, canvasDisplayBox(n)]));
  const area = (id: string) => boxes.get(id)!.width * boxes.get(id)!.height;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const groups = nodes.filter((n) => isKnownCanvasNode(n) && n.type === 'group');
  const parent = new Map<string, string | null>();
  for (const n of nodes) {
    const b = boxes.get(n.id)!;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    let best: string | null = null;
    for (const g of groups) {
      if (g.id === n.id) continue;
      const f = boxes.get(g.id)!;
      if (cx < f.x || cx > f.x + f.width || cy < f.y || cy > f.y + f.height) continue;
      // A group only holds what is smaller than it (ties by document order), so nesting has no loops.
      if (n.type === 'group' && (area(g.id) < area(n.id) || (area(g.id) === area(n.id) && index.get(g.id)! > index.get(n.id)!))) continue;
      if (best === null || area(g.id) < area(best)) best = g.id;
    }
    parent.set(n.id, best);
  }
  const children = new Map<string | null, string[]>();
  for (const n of nodes) {
    const p = parent.get(n.id)!;
    const list = children.get(p);
    if (list) list.push(n.id);
    else children.set(p, [n.id]);
  }
  return { boxes, parent, children, index };
}

function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function normalised(v: ArrayLike<number>): Float32Array | null {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  if (!v.length || !Number.isFinite(n) || n === 0) return null;
  const k = 1 / Math.sqrt(n);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * k;
  return out;
}

/**
 * The score above which two cards count as related: one standard deviation above the mean of
 * the pairs on this canvas, so it adapts to models whose scores run high (nomic) or low (OpenAI).
 */
function relatedThreshold(ids: readonly string[], vec: ReadonlyMap<string, Float32Array>): number {
  const sample = ids.filter((id) => vec.has(id)).slice(0, 300);
  const scores: number[] = [];
  for (let i = 0; i < sample.length; i++) for (let j = i + 1; j < sample.length; j++) scores.push(cosine(vec.get(sample[i])!, vec.get(sample[j])!));
  if (scores.length < 3) return 0.6;
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
  return Math.max(0.3, Math.min(0.95, mean + sd));
}

/**
 * Least-squares positions that keep order and spacing: tops as close to `want` as possible with
 * `top[i+1] >= top[i] + height[i] + gap`. Pool-adjacent-violators on the shifted targets.
 */
function packColumn(want: readonly number[], heights: readonly number[], gap: number): number[] {
  const offset: number[] = [];
  let acc = 0;
  for (let i = 0; i < want.length; i++) {
    offset.push(acc);
    acc += heights[i] + gap;
  }
  const blocks: Array<{ sum: number; n: number }> = [];
  for (let i = 0; i < want.length; i++) {
    blocks.push({ sum: want[i] - offset[i], n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
      const last = blocks.pop()!;
      blocks[blocks.length - 1].sum += last.sum;
      blocks[blocks.length - 1].n += last.n;
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.sum / b.n + offset[out.length]);
  return out;
}

/** Arrow crossings between two adjacent columns, counted with a Fenwick tree. */
function crossings(segments: Array<[number, number]>, size: number): number {
  segments.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const tree = new Array<number>(size + 1).fill(0);
  let count = 0;
  let seen = 0;
  for (const [, v] of segments) {
    let le = 0;
    for (let i = v + 1; i > 0; i -= i & -i) le += tree[i];
    count += seen - le;
    for (let i = v + 1; i <= size; i += i & -i) tree[i]++;
    seen++;
  }
  return count;
}

/**
 * Lay out one flow (a connected set of units) in columns. Returns positions with the top-left of
 * the flow at 0,0.
 */
function layoutFlow(ids: readonly string[], edges: readonly UnitEdge[], size: (id: string) => Size, order: ReadonlyMap<string, number>): Map<string, Pos> {
  const byOrder = (a: string, b: string) => order.get(a)! - order.get(b)!;
  const succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of edges) {
    succ.get(e.from)!.push(e.to);
    indeg.set(e.to, indeg.get(e.to)! + 1);
  }
  for (const list of succ.values()) list.sort(byOrder);

  // 1. Break cycles: arrows that point back up a depth-first walk are turned around for layering.
  const state = new Map<string, 1 | 2>();
  const dag = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  const roots = [...ids].sort((a, b) => (indeg.get(a)! === 0 ? 0 : 1) - (indeg.get(b)! === 0 ? 0 : 1) || byOrder(a, b));
  for (const root of roots) {
    if (state.has(root)) continue;
    const stack: Array<[string, number]> = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [v, i] = top;
      const next = succ.get(v)![i];
      if (next === undefined) {
        state.set(v, 2);
        stack.pop();
        continue;
      }
      top[1]++;
      if (next === v) continue;
      if (state.get(next) === 1) dag.get(next)!.add(v);
      else {
        dag.get(v)!.add(next);
        if (!state.has(next)) {
          state.set(next, 1);
          stack.push([next, 0]);
        }
      }
    }
  }
  for (const [v, set] of dag) for (const w of set) if (dag.get(w)!.has(v)) dag.get(w)!.delete(v);

  // 2. Columns: longest path from the sources, then sources pulled right next to what they point at.
  const preds = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [v, set] of dag) for (const w of set) preds.get(w)!.push(v);
  const topo: string[] = [];
  const remaining = new Map(ids.map((id) => [id, preds.get(id)!.length]));
  const queue = ids.filter((id) => remaining.get(id) === 0).sort(byOrder);
  while (queue.length) {
    const v = queue.shift()!;
    topo.push(v);
    for (const w of [...dag.get(v)!].sort(byOrder)) {
      remaining.set(w, remaining.get(w)! - 1);
      if (remaining.get(w) === 0) queue.push(w);
    }
  }
  const rank = new Map<string, number>();
  for (const v of topo) rank.set(v, preds.get(v)!.reduce((r, p) => Math.max(r, rank.get(p)! + 1), 0));
  for (const v of topo) {
    if (preds.get(v)!.length || !dag.get(v)!.size) continue;
    rank.set(v, Math.min(...[...dag.get(v)!].map((w) => rank.get(w)!)) - 1);
  }
  const used = [...new Set(rank.values())].sort((a, b) => a - b);
  const compact = new Map(used.map((r, i) => [r, i]));
  for (const v of ids) rank.set(v, compact.get(rank.get(v)!)!);

  // 3. Arrows spanning several columns get a pass-through point in each column between, so the
  //    ordering keeps a lane free for them.
  const layers: string[][] = used.map(() => []);
  const passH = new Set<string>();
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    (down.get(a) ?? down.set(a, []).get(a)!).push(b);
    (up.get(b) ?? up.set(b, []).get(b)!).push(a);
  };
  let pass = 0;
  for (const v of ids) layers[rank.get(v)!].push(v);
  for (const v of ids) {
    for (const w of dag.get(v)!) {
      let prev = v;
      for (let r = rank.get(v)! + 1; r < rank.get(w)!; r++) {
        const p = `\u0000pass${pass++}`;
        passH.add(p);
        rank.set(p, r);
        layers[r].push(p);
        link(prev, p);
        prev = p;
      }
      link(prev, w);
    }
  }

  // 4. Order each column: start from a depth-first walk, then barycentre sweeps, keeping the best.
  const seen = new Map<string, number>();
  const walk = (v: string) => {
    const stack = [v];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.set(x, seen.size);
      const next = down.get(x) ?? [];
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
    }
  };
  for (const v of [...ids].sort((a, b) => rank.get(a)! - rank.get(b)! || byOrder(a, b))) walk(v);
  for (const layer of layers) layer.sort((a, b) => (seen.get(a) ?? 0) - (seen.get(b) ?? 0));

  const index = new Map<string, number>();
  const reindex = () => layers.forEach((layer) => layer.forEach((v, i) => index.set(v, i)));
  const totalCrossings = () => {
    let c = 0;
    for (let r = 0; r + 1 < layers.length; r++) {
      const segs: Array<[number, number]> = [];
      for (const v of layers[r]) for (const w of down.get(v) ?? []) segs.push([index.get(v)!, index.get(w)!]);
      c += crossings(segs, layers[r + 1].length);
    }
    return c;
  };
  reindex();
  let best = layers.map((l) => [...l]);
  let bestCrossings = totalCrossings();
  const segmentCount = [...down.values()].reduce((n, l) => n + l.length, 0);
  const sweeps = segmentCount > 2000 ? 4 : 24;
  for (let it = 0; it < sweeps && bestCrossings > 0; it++) {
    const goingDown = it % 2 === 0;
    for (let k = 1; k < layers.length; k++) {
      const r = goingDown ? k : layers.length - 1 - k;
      const ref = goingDown ? up : down;
      const bary = new Map<string, number>();
      for (const v of layers[r]) {
        const ns = ref.get(v) ?? [];
        bary.set(v, ns.length ? ns.reduce((s, w) => s + index.get(w)!, 0) / ns.length : index.get(v)!);
      }
      layers[r].sort((a, b) => bary.get(a)! - bary.get(b)! || index.get(a)! - index.get(b)!);
      layers[r].forEach((v, i) => index.set(v, i));
    }
    const c = totalCrossings();
    if (c < bestCrossings) {
      bestCrossings = c;
      best = layers.map((l) => [...l]);
    }
  }
  best.forEach((l, r) => (layers[r] = l));
  reindex();

  // 5. Heights: start stacked, then pull each card level with the middle of its neighbours,
  //    keeping the order and the gaps (a few passes down and up the columns).
  const h = (v: string) => (passH.has(v) ? PASS_HEIGHT : size(v).h);
  const top = new Map<string, number>();
  for (const layer of layers) {
    let y = 0;
    for (const v of layer) {
      top.set(v, y);
      y += h(v) + ROW_GAP;
    }
    const shift = (y - ROW_GAP) / 2;
    for (const v of layer) top.set(v, top.get(v)! - shift);
  }
  const mid = (v: string) => top.get(v)! + h(v) / 2;
  for (let it = 0; it < 16; it++) {
    const goingDown = it % 2 === 0;
    for (let k = 0; k < layers.length; k++) {
      const layer = layers[goingDown ? k : layers.length - 1 - k];
      const want = layer.map((v) => {
        const ns = [...(up.get(v) ?? []), ...(down.get(v) ?? [])];
        return ns.length ? ns.reduce((s, w) => s + mid(w), 0) / ns.length - h(v) / 2 : top.get(v)!;
      });
      const placed = packColumn(
        want,
        layer.map((v) => h(v)),
        ROW_GAP,
      );
      layer.forEach((v, i) => top.set(v, placed[i]));
    }
  }

  // 6. Columns sit side by side, wide enough apart for the longest arrow label.
  const longest = edges.reduce((m, e) => Math.max(m, e.label), 0);
  const gap = Math.min(COLUMN_GAP_MAX, Math.max(COLUMN_GAP, 72 + longest * 7));
  const out = new Map<string, Pos>();
  let x = 0;
  for (const layer of layers) {
    let width = 0;
    for (const v of layer) {
      if (passH.has(v)) continue;
      out.set(v, { x, y: top.get(v)! });
      width = Math.max(width, size(v).w);
    }
    x += width + gap;
  }
  return normalise(out);
}

/** Shift positions so the top-left is at 0,0 and snap them to the grid. */
function normalise(pos: Map<string, Pos>): Map<string, Pos> {
  let minX = Infinity;
  let minY = Infinity;
  for (const p of pos.values()) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
  }
  for (const [id, p] of pos) pos.set(id, { x: snapToGrid(p.x - minX), y: snapToGrid(p.y - minY) });
  return pos;
}

/** Cards in rows, roughly square, in the order given. */
function layoutCluster(ids: readonly string[], size: (id: string) => Size): Map<string, Pos> {
  const cols = Math.max(1, Math.ceil(Math.sqrt(ids.length)));
  const colWidth = Math.max(...ids.map((id) => size(id).w));
  const out = new Map<string, Pos>();
  let y = 0;
  for (let i = 0; i < ids.length; i += cols) {
    const row = ids.slice(i, i + cols);
    row.forEach((id, j) => out.set(id, { x: j * (colWidth + CLUSTER_GAP), y }));
    y += Math.max(...row.map((id) => size(id).h)) + CLUSTER_GAP;
  }
  return normalise(out);
}

interface Block {
  pos: Map<string, Pos>;
  w: number;
  h: number;
}

function block(pos: Map<string, Pos>, size: (id: string) => Size): Block {
  let w = 0;
  let h = 0;
  for (const [id, p] of pos) {
    w = Math.max(w, p.x + size(id).w);
    h = Math.max(h, p.y + size(id).h);
  }
  return { pos, w, h };
}

/** Place blocks in rows (largest first), wrapping at a width that keeps the whole roughly 16:10. */
function packBlocks(blocks: readonly Block[]): Map<string, Pos> {
  const out = new Map<string, Pos>();
  if (!blocks.length) return out;
  const area = blocks.reduce((a, b) => a + (b.w + BLOCK_GAP) * (b.h + BLOCK_GAP), 0);
  const maxW = Math.max(...blocks.map((b) => b.w));
  const width = Math.max(maxW, Math.sqrt(area * 1.6));
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const b of blocks) {
    if (x > 0 && x + b.w > width) {
      x = 0;
      y += rowH + BLOCK_GAP;
      rowH = 0;
    }
    for (const [id, p] of b.pos) out.set(id, { x: snapToGrid(p.x + x), y: snapToGrid(p.y + y) });
    x += b.w + BLOCK_GAP;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

/** The plan for a tidy layout of `doc`. Apply it with `applyTidyPlan`. */
export function tidyCanvas(doc: CanvasDocument, opts: TidyOptions = {}): TidyPlan {
  const nodes = doc.nodes;
  const plan: TidyPlan = { nodes: {}, edges: {}, flows: 0, nearby: 0, clusters: 0 };
  if (!nodes.length) return plan;
  const { boxes, parent, children, index } = containment(nodes);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const vec = new Map<string, Float32Array>();
  for (const [id, v] of opts.vectors ?? []) {
    const n = normalised(v);
    if (n && nodeById.has(id)) vec.set(id, n);
  }

  const sizes = new Map<string, Size>();
  const size = (id: string) => sizes.get(id)!;
  const rel = new Map<string, Pos>();

  /** The ancestor of `id` (or `id` itself) whose parent is `container`, or null. */
  const lift = (id: string, container: string | null): string | null => {
    let cur: string | null = id;
    for (let guard = 0; cur !== null && guard < nodes.length + 1; guard++) {
      const p: string | null = parent.get(cur) ?? null;
      if (p === container) return cur;
      cur = p;
    }
    return null;
  };

  const layoutContainer = (container: string | null): Size => {
    const kids = children.get(container) ?? [];
    for (const k of kids) {
      if (children.get(k)?.length) {
        const inner = layoutContainer(k);
        sizes.set(k, { w: Math.ceil((inner.w + GROUP_PADDING * 2) / 8) * 8, h: Math.ceil((inner.h + GROUP_PADDING * 2) / 8) * 8 });
      } else sizes.set(k, { w: boxes.get(k)!.width, h: boxes.get(k)!.height });
    }
    if (!kids.length) return { w: 0, h: 0 };

    // Arrows between units of this container (an arrow into a group's card joins the group).
    const pairs = new Map<string, UnitEdge>();
    for (const e of doc.edges) {
      if (!nodeById.has(e.fromNode) || !nodeById.has(e.toNode)) continue;
      const a = lift(e.fromNode, container);
      const b = lift(e.toNode, container);
      if (!a || !b || a === b) continue;
      const key = `${a}\u0000${b}`;
      const label = typeof e.label === 'string' ? e.label.trim().length : 0;
      const known = pairs.get(key);
      if (known) known.label = Math.max(known.label, label);
      else pairs.set(key, { from: a, to: b, label });
    }
    const unitEdges = [...pairs.values()];
    const degree = new Map<string, number>();
    for (const e of unitEdges) {
      degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
      degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
    }

    // Cards with no arrows that are close in meaning to a card in a flow join that flow next to it.
    const joined = kids.filter((k) => degree.has(k));
    const loose = kids.filter((k) => !degree.has(k));
    const threshold = vec.size ? relatedThreshold(kids, vec) : Infinity;
    const nearEdges: UnitEdge[] = [];
    const stillLoose: string[] = [];
    for (const u of loose) {
      const v = vec.get(u);
      let bestId: string | null = null;
      let bestScore = -Infinity;
      if (v) {
        for (const c of joined) {
          const w = vec.get(c);
          if (!w) continue;
          const s = cosine(v, w);
          if (s > bestScore) {
            bestScore = s;
            bestId = c;
          }
        }
      }
      if (bestId && bestScore >= threshold) {
        nearEdges.push({ from: bestId, to: u, label: 0 });
        plan.nearby++;
      } else stillLoose.push(u);
    }

    // Flows: connected sets of units, by arrows and by meaning.
    const adj = new Map<string, string[]>();
    for (const e of [...unitEdges, ...nearEdges]) {
      (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)!).push(e.to);
      (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)!).push(e.from);
    }
    const comp = new Map<string, number>();
    const flows: string[][] = [];
    for (const k of kids) {
      if (comp.has(k) || !adj.has(k)) continue;
      const members: string[] = [];
      const stack = [k];
      comp.set(k, flows.length);
      while (stack.length) {
        const v = stack.pop()!;
        members.push(v);
        for (const w of adj.get(v)!) {
          if (comp.has(w)) continue;
          comp.set(w, flows.length);
          stack.push(w);
        }
      }
      flows.push(members.sort((a, b) => index.get(a)! - index.get(b)!));
    }
    const blocks: Block[] = [];
    flows
      .map((members) => {
        const set = new Set(members);
        const own = [...unitEdges, ...nearEdges].filter((e) => set.has(e.from) && set.has(e.to));
        return block(layoutFlow(members, own, size, index), size);
      })
      .sort((a, b) => b.pos.size - a.pos.size || b.w * b.h - a.w * a.h)
      .forEach((b) => blocks.push(b));
    plan.flows += flows.length;

    // The rest: clusters by meaning (greedy, closest cluster above the threshold), else by colour.
    const clusters: string[][] = [];
    if (vec.size) {
      const withVec = stillLoose.filter((u) => vec.has(u));
      for (const u of withVec) {
        let bestIx = -1;
        let bestScore = -Infinity;
        clusters.forEach((cl, i) => {
          const s = cl.reduce((a, m) => a + cosine(vec.get(u)!, vec.get(m)!), 0) / cl.length;
          if (s > bestScore) {
            bestScore = s;
            bestIx = i;
          }
        });
        if (bestIx >= 0 && bestScore >= threshold) clusters[bestIx].push(u);
        else clusters.push([u]);
      }
      const rest = stillLoose.filter((u) => !vec.has(u));
      if (rest.length) clusters.push(...byColour(rest, nodeById));
    } else clusters.push(...byColour(stillLoose, nodeById));
    // Singletons with nothing alike share one cluster rather than scattering.
    const singles = clusters.filter((c) => c.length === 1).flat();
    const kept = clusters.filter((c) => c.length > 1);
    if (singles.length) kept.push(singles);
    kept.sort((a, b) => b.length - a.length);
    for (const cl of kept) blocks.push(block(layoutCluster(cl, size), size));
    plan.clusters += kept.length;

    const placed = packBlocks(blocks);
    for (const [id, p] of placed) rel.set(id, p);
    const b = unionBoxes([...placed].map(([id, p]) => ({ x: p.x, y: p.y, width: size(id).w, height: size(id).h })))!;
    return { w: b.x + b.width, h: b.y + b.height };
  };

  layoutContainer(null);

  // Absolute positions: the layout keeps the top-left corner the canvas had.
  const origin = unionBoxes([...boxes.values()])!;
  const absolute = new Map<string, Pos>();
  const place = (container: string | null, at: Pos) => {
    for (const k of children.get(container) ?? []) {
      const p = rel.get(k)!;
      const abs = { x: snapToGrid(at.x + p.x), y: snapToGrid(at.y + p.y) };
      absolute.set(k, abs);
      if (children.get(k)?.length) place(k, { x: abs.x + GROUP_PADDING, y: abs.y + GROUP_PADDING });
    }
  };
  place(null, { x: snapToGrid(origin.x), y: snapToGrid(origin.y) });

  const finalBox = new Map<string, Box>();
  for (const n of nodes) {
    const p = absolute.get(n.id)!;
    const s = size(n.id);
    finalBox.set(n.id, { x: p.x, y: p.y, width: s.w, height: s.h });
    const entry: TidyPlan['nodes'][string] = { x: p.x, y: p.y };
    const shown = boxes.get(n.id)!;
    if (children.get(n.id)?.length && (s.w !== shown.width || s.h !== shown.height)) Object.assign(entry, { width: s.w, height: s.h });
    plan.nodes[n.id] = entry;
  }
  for (const e of doc.edges) {
    const a = finalBox.get(e.fromNode);
    const b = finalBox.get(e.toNode);
    if (!a || !b || e.fromNode === e.toNode) continue;
    const [fromSide, toSide] = arrowSides(a, b);
    plan.edges[e.id] = { fromSide, toSide };
  }
  return plan;
}

/** Cards grouped by colour (uncoloured last), each group in document order. */
function byColour(ids: readonly string[], nodes: ReadonlyMap<string, CanvasNode>): string[][] {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const c = typeof nodes.get(id)!.color === 'string' ? (nodes.get(id)!.color as string) : '\uffff';
    (groups.get(c) ?? groups.set(c, []).get(c)!).push(id);
  }
  return [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, list]) => list);
}

/** Left-to-right sides when the cards are apart sideways, otherwise the sides that face each other. */
function arrowSides(from: Box, to: Box): [CanvasSide, CanvasSide] {
  if (to.x - (from.x + from.width) >= 24) return ['right', 'left'];
  if (from.x - (to.x + to.width) >= 24) return ['left', 'right'];
  return facingSides(from, to);
}

/** `doc` with a tidy plan applied, or `doc` itself when nothing changes. */
export function applyTidyPlan(doc: CanvasDocument, plan: TidyPlan): CanvasDocument {
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    const p = plan.nodes[n.id];
    if (!p) return n;
    const next = { ...n, x: p.x, y: p.y, ...(p.width !== undefined ? { width: p.width } : {}), ...(p.height !== undefined ? { height: p.height } : {}) };
    if (next.x === n.x && next.y === n.y && next.width === n.width && next.height === n.height) return n;
    changed = true;
    return next as CanvasNode;
  });
  const edges = doc.edges.map((e) => {
    const s = plan.edges[e.id];
    if (!s || (e.fromSide === s.fromSide && e.toSide === s.toSide)) return e;
    changed = true;
    return { ...e, fromSide: s.fromSide, toSide: s.toSide };
  });
  return changed ? { ...doc, nodes, edges } : doc;
}
