// MCP tools for canvases (#45): list_canvases, get_canvas, add_to_canvas, remove_from_canvas, delete_canvas.
//
// Reads and writes go through `lib.canvases` (the CanvasStore), so every change is validated,
// keeps ids, node order and unknown properties, is committed under the agent's name and is
// announced as a `canvas` event: an open canvas page reloads, or shows its conflict dialog
// when it has unsaved edits.

import { randomBytes } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CanvasConflictError,
  isKnownCanvasNode,
  slugify,
  type CanvasDetail,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasFileRef,
  type CanvasNode,
  type Item,
  type Library,
} from '@cabinet/core';
import {
  ARROW_GAP,
  PLACE_GAP,
  boxCenter,
  boxContainsPoint,
  cardSize,
  columnBoxes,
  facingSides,
  gridBoxes,
  growBox,
  isGroupNode,
  nodeBox,
  placeInFreeSpot,
  textCardSize,
  unionBoxes,
  type Box,
  type Point,
} from '@cabinet/core/canvas-place';

export interface CanvasToolContext {
  lib: () => Library;
  /** Git author for writes, `agent:<name>`. */
  author: string;
  /** Resolve an item reference (id, slug, title, [[link]]); throws a helpful error when nothing matches. */
  resolve: (ref: string) => Item;
  guard: <A>(fn: (args: A) => Promise<any> | any) => (args: A) => Promise<any>;
  json: (data: unknown) => { content: Array<{ type: 'text'; text: string }> };
}

/** Most cards one `add_to_canvas` call may place. */
export const MAX_ADD_CARDS = 50;
/** Most cards, and most arrows, one `remove_from_canvas` call may name. */
export const MAX_REMOVE = 200;
/** Longest text card an agent may write, in characters. */
export const MAX_TEXT_CARD = 10_000;
/** Longest arrow label. */
export const MAX_ARROW_LABEL = 200;
/** Text cards are shown up to this many characters in `get_canvas`. */
const TEXT_PREVIEW = 2000;

const COLOR_RE = /^(?:[1-6]|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})$/;

const DIRECTIONS = ['existing_to_new', 'new_to_existing'] as const;
type Direction = (typeof DIRECTIONS)[number];

function newId(taken: Set<string>): string {
  let id: string;
  do id = randomBytes(8).toString('hex');
  while (taken.has(id));
  taken.add(id);
  return id;
}

/** Find a canvas by slug, file name, path or display name (case-insensitive). */
export function findCanvas(lib: Library, ref: string): string {
  const clean = ref
    .trim()
    .replace(/^canvases\//, '')
    .replace(/\.canvas$/i, '');
  if (!clean) throw new Error('Give a canvas name or slug. Call list_canvases to see them.');
  // Match against the real file names, never `exists()`: on a case-insensitive disk "Main"
  // would find main.canvas and then be written and committed under the wrong path.
  const all = lib.canvases.list({ seed: false });
  const lower = clean.toLowerCase();
  const slug = slugify(clean);
  const hit =
    all.find((c) => c.slug === clean) ??
    all.find((c) => c.slug.toLowerCase() === lower) ??
    all.find((c) => c.name.toLowerCase() === lower) ??
    all.find((c) => c.slug === slug);
  if (hit) return hit.slug;
  const names = all.map((c) => `${c.name} (${c.slug})`).join(', ');
  throw new Error(`No canvas matches "${ref}".${names ? ` Canvases: ${names}.` : ' There are no canvases yet.'} Call list_canvases to see them.`);
}

function textOf(node: CanvasNode): string {
  return typeof node.text === 'string' ? node.text : '';
}

/** A short human name for a card, used to read arrows: the item title, the text, the URL or the group label. */
function cardTitle(node: CanvasNode, items: Record<string, CanvasFileRef>): string {
  if (!isKnownCanvasNode(node)) return `${node.type} card`;
  switch (node.type) {
    case 'file': {
      const ref = items[node.file];
      return ref && !ref.missing ? ref.title : `${node.file} (missing)`;
    }
    case 'text': {
      const t = textOf(node).replace(/\s+/g, ' ').trim();
      return `“${t.length > 60 ? t.slice(0, 59) + '…' : t}”`;
    }
    case 'link':
      return node.url;
    case 'group':
      return `group “${typeof node.label === 'string' && node.label.trim() ? node.label : 'Group'}”`;
  }
}

function groupLabel(node: CanvasNode): string {
  return typeof node.label === 'string' && node.label.trim() ? node.label : 'Group';
}

function geometry(node: CanvasNode) {
  return { x: node.x, y: node.y, width: node.width, height: node.height };
}

function edgeDirection(e: CanvasEdge): 'forward' | 'backward' | 'both' | 'none' {
  const to = (e.toEnd ?? 'arrow') === 'arrow';
  const from = (e.fromEnd ?? 'none') === 'arrow';
  return to && from ? 'both' : to ? 'forward' : from ? 'backward' : 'none';
}

/** The canvas as an agent reads it: cards with the items they show, groups with their members, arrows spelled out. */
export function describeCanvas(detail: CanvasDetail) {
  const { doc, items } = detail;
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const groupOf = new Map<string, CanvasNode>();
  // Membership is geometric, as in the app: the smallest group whose frame holds the card's
  // centre. A group only sits inside a larger group.
  const groupNodes = doc.nodes.filter(isGroupNode);
  // Boxes as drawn: sizes below a card's minimum (files from other tools) count at the minimum.
  const areaOf = (node: CanvasNode) => {
    const b = nodeBox(node);
    return b.width * b.height;
  };
  for (const n of doc.nodes) {
    const c = boxCenter(nodeBox(n));
    const area = areaOf(n);
    let best: { node: CanvasNode; area: number } | null = null;
    for (const g of groupNodes) {
      const ga = areaOf(g);
      if (g.id === n.id || ga <= area || !boxContainsPoint(nodeBox(g), c)) continue;
      if (!best || ga < best.area) best = { node: g, area: ga };
    }
    if (best) groupOf.set(n.id, best.node);
  }
  const cards = doc.nodes
    .filter((n) => !isGroupNode(n))
    .map((n) => {
      const base: Record<string, unknown> = { id: n.id };
      if (!isKnownCanvasNode(n)) Object.assign(base, { kind: 'other', type: n.type });
      else if (n.type === 'file') {
        const ref = items[n.file];
        if (ref && !ref.missing) {
          Object.assign(base, {
            kind: 'item',
            item: { slug: ref.slug, title: ref.title, type: ref.type, status: ref.status, ...(ref.why ? { why: ref.why } : {}), ...(ref.url ? { url: ref.url } : {}) },
            file: n.file,
          });
        } else Object.assign(base, { kind: 'missing_item', file: n.file });
        if (typeof n.subpath === 'string') base.subpath = n.subpath;
      } else if (n.type === 'text') {
        const t = textOf(n);
        Object.assign(base, { kind: 'text', text: t.length > TEXT_PREVIEW ? t.slice(0, TEXT_PREVIEW) + '…' : t });
        if (n.cabinetStyle === 'plain') base.style = 'plain';
      } else if (n.type === 'link') Object.assign(base, { kind: 'link', url: n.url });
      const g = groupOf.get(n.id);
      if (g) base.group = groupLabel(g);
      if (typeof n.color === 'string') base.color = n.color;
      return { ...base, ...geometry(n) };
    });
  const groups = doc.nodes
    .filter(isGroupNode)
    .map((g) => {
      const parent = groupOf.get(g.id);
      return {
        id: g.id,
        label: groupLabel(g),
        cards: doc.nodes.filter((n) => groupOf.get(n.id)?.id === g.id).map((n) => n.id),
        ...(parent ? { group: groupLabel(parent) } : {}),
        ...(typeof g.color === 'string' ? { color: g.color } : {}),
        ...geometry(g),
      };
    });
  const arrows = doc.edges.map((e) => {
    const from = byId.get(e.fromNode)!;
    const to = byId.get(e.toNode)!;
    const direction = edgeDirection(e);
    const sep = direction === 'both' ? '↔' : direction === 'none' ? '—' : direction === 'backward' ? '←' : '→';
    const label = typeof e.label === 'string' && e.label.trim() ? e.label : undefined;
    return {
      id: e.id,
      from: e.fromNode,
      to: e.toNode,
      ...(label ? { label } : {}),
      direction,
      reads: `${cardTitle(from, items)} ${sep}${label ? ` ${label} ${sep}` : ''} ${cardTitle(to, items)}`,
      ...(typeof e.color === 'string' ? { color: e.color } : {}),
    };
  });
  return {
    slug: detail.slug,
    name: detail.name,
    path: detail.path,
    updated: detail.updated,
    hash: detail.hash,
    counts: { cards: cards.length, groups: groups.length, arrows: arrows.length },
    cards,
    groups,
    arrows,
  };
}

/** The card on the canvas that `ref` names: a node id, a library item shown on it, a group label or a text card's text. */
function findCard(lib: Library, detail: CanvasDetail, ref: string): CanvasNode {
  const { doc } = detail;
  const clean = ref.trim();
  const byId = doc.nodes.find((n) => n.id === clean);
  if (byId) return byId;
  const item = lib.find(clean.replace(/^\[\[|\]\]$/g, ''));
  if (item) {
    const node = doc.nodes.find((n) => isKnownCanvasNode(n) && n.type === 'file' && n.file === item.path);
    if (node) return node;
  }
  const lower = clean.toLowerCase();
  const group = doc.nodes.find((n) => isKnownCanvasNode(n) && n.type === 'group' && groupLabel(n).toLowerCase() === lower);
  if (group) return group;
  const text = doc.nodes.find((n) => isKnownCanvasNode(n) && n.type === 'text' && textOf(n).trim().toLowerCase() === lower);
  if (text) return text;
  throw new Error(
    item
      ? `"${item.title}" is not on canvas "${detail.name}". Add it first, or use a card id from get_canvas.`
      : `No card on canvas "${detail.name}" matches "${ref}". Use a card id from get_canvas, the slug of an item on the canvas, a group label or a text card's text.`,
  );
}

export interface AddCardInput {
  item?: string;
  text?: string;
  color?: string;
}

export interface ConnectInput {
  card: string;
  label?: string;
  direction?: Direction;
}

export interface AddToCanvasInput {
  canvas: string;
  cards: AddCardInput[];
  connect?: ConnectInput[];
  near?: string;
}

interface PlannedCard {
  input: AddCardInput;
  item?: Item;
  existing?: CanvasNode;
}

/** Check the cards and arrows before anything is read from the canvas. */
function validateInput(ctx: CanvasToolContext, input: AddToCanvasInput): PlannedCard[] {
  if (!input.cards.length) throw new Error('Give at least one card: { item } or { text }.');
  if (input.cards.length > MAX_ADD_CARDS) throw new Error(`At most ${MAX_ADD_CARDS} cards per call.`);
  return input.cards.map((c, i) => {
    const where = `cards[${i}]`;
    const hasItem = typeof c.item === 'string' && c.item.trim() !== '';
    const hasText = typeof c.text === 'string' && c.text.trim() !== '';
    if (hasItem === hasText) throw new Error(`${where} needs exactly one of "item" (a library item) or "text" (a text card).`);
    if (hasText && c.text!.length > MAX_TEXT_CARD) throw new Error(`${where} text is ${c.text!.length} characters; the limit is ${MAX_TEXT_CARD}.`);
    if (c.color !== undefined && !COLOR_RE.test(c.color)) throw new Error(`${where} color must be a preset "1"–"6" (red, orange, yellow, green, cyan, purple) or a hex colour like "#1d3f6e".`);
    return hasItem ? { input: c, item: ctx.resolve(c.item!) } : { input: c };
  });
}

/** Plan and apply one `add_to_canvas` call on the current version of the canvas. Pure apart from `lib.find`. */
function plan(lib: Library, detail: CanvasDetail, cards: PlannedCard[], input: AddToCanvasInput) {
  const doc: CanvasDocument = { ...detail.doc, nodes: [...detail.doc.nodes], edges: [...detail.doc.edges] };
  const ids = new Set<string>([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id)]);
  const targets = (input.connect ?? []).map((c) => ({ ...c, node: findCard(lib, detail, c.card) }));
  const anchor = input.near ? findCard(lib, detail, input.near) : targets[0]?.node;

  // Items already on the canvas are not placed again; arrows still reach their card.
  const seen = new Map<string, CanvasNode>();
  for (const n of doc.nodes) if (isKnownCanvasNode(n) && n.type === 'file' && !seen.has(n.file)) seen.set(n.file, n);
  const fresh: PlannedCard[] = [];
  const reused: PlannedCard[] = [];
  const placedPaths = new Set<string>();
  for (const c of cards) {
    if (c.item) {
      const there = seen.get(c.item.path);
      if (there) {
        if (!reused.some((r) => r.existing?.id === there.id)) reused.push({ ...c, existing: there });
        continue;
      }
      if (placedPaths.has(c.item.path)) continue; // the same item twice in one call
      placedPaths.add(c.item.path);
    }
    fresh.push(c);
  }

  // Placement: next to the card the new ones join (or `near`), else near the middle of the
  // canvas, in the nearest spot that touches no card or group. Cards joined by arrows stand in
  // a column to the right of their card, far enough away for the arrow's label to show.
  const sizes = fresh.map((c) => (c.item ? cardSize(c.item.type) : textCardSize(c.input.text!)));
  const layout = targets.length ? 'columns' : 'grid';
  const laid = unionBoxes(layout === 'columns' ? columnBoxes(sizes, [0, 0]) : gridBoxes(sizes, [0, 0]));
  const joinedIds = new Set(targets.map((t) => t.node.id));
  const obstacles = doc.nodes.map((n) => (joinedIds.has(n.id) ? growBox(nodeBox(n), ARROW_GAP - PLACE_GAP) : nodeBox(n)));
  let centre: Point = [0, 0];
  if (laid && anchor) {
    const a = nodeBox(anchor);
    const room = targets.length ? ARROW_GAP : PLACE_GAP;
    centre = [a.x + a.width + room + laid.width / 2, a.y + a.height / 2];
  } else if (laid) {
    const all = unionBoxes(doc.nodes.map(nodeBox));
    if (all) centre = boxCenter(all);
  }
  const boxes = placeInFreeSpot(obstacles, sizes, centre, PLACE_GAP, layout);
  const added: CanvasNode[] = fresh.map((c, i) => {
    const box: Box = boxes[i];
    const node: CanvasNode = c.item
      ? { id: newId(ids), type: 'file', file: c.item.path, ...box }
      : { id: newId(ids), type: 'text', text: c.input.text!.trim(), ...box };
    if (c.input.color) node.color = c.input.color;
    return node;
  });
  doc.nodes.push(...added);

  // Arrows from (or to) each existing target, for every new or reused card.
  const joined = [...added, ...reused.map((r) => r.existing!)];
  const arrows: CanvasEdge[] = [];
  for (const t of targets) {
    for (const card of joined) {
      if (card.id === t.node.id) continue;
      const [from, to] = (t.direction ?? 'existing_to_new') === 'existing_to_new' ? [t.node, card] : [card, t.node];
      const label = t.label?.trim() || undefined;
      const dup = [...doc.edges, ...arrows].some((e) => e.fromNode === from.id && e.toNode === to.id && (e.label?.trim() || undefined) === label);
      if (dup) continue;
      const [fromSide, toSide] = facingSides(nodeBox(from), nodeBox(to));
      const edge: CanvasEdge = { id: newId(ids), fromNode: from.id, fromSide, toNode: to.id, toSide, toEnd: 'arrow' };
      if (label) edge.label = label;
      arrows.push(edge);
    }
  }
  doc.edges.push(...arrows);
  return { doc, added, reused, arrows };
}

function countParts(cards: number, arrows: number): string {
  const parts: string[] = [];
  if (cards) parts.push(`${cards} card${cards === 1 ? '' : 's'}`);
  if (arrows) parts.push(`${arrows} arrow${arrows === 1 ? '' : 's'}`);
  return parts.join(' and ');
}

export function addToCanvas(ctx: CanvasToolContext, input: AddToCanvasInput) {
  for (const c of input.connect ?? []) {
    if (!c.card?.trim()) throw new Error('Each connect entry needs "card": the card to join the new ones to.');
    if (c.label !== undefined && c.label.length > MAX_ARROW_LABEL) throw new Error(`Arrow labels can be at most ${MAX_ARROW_LABEL} characters.`);
  }
  const lib = ctx.lib();
  const cards = validateInput(ctx, input);
  const slug = findCanvas(lib, input.canvas);
  // The store refuses a save when the file changed since it was read; re-plan on the new version.
  for (let attempt = 0; ; attempt++) {
    const detail = lib.canvases.get(slug);
    const p = plan(lib, detail, cards, input);
    const titles = new Map(cards.filter((c) => c.item).map((c) => [c.item!.path, c.item!]));
    const report = {
      canvas: slug,
      name: detail.name,
      added: p.added.map((n) => {
        const item = typeof n.file === 'string' ? titles.get(n.file) : undefined;
        return item
          ? { id: n.id, kind: 'item', item: item.slug, title: item.title, ...geometry(n) }
          : { id: n.id, kind: 'text', text: textOf(n), ...geometry(n) };
      }),
      already_on_canvas: p.reused.map((r) => ({ id: r.existing!.id, item: r.item!.slug, title: r.item!.title })),
      arrows: p.arrows.map((e) => ({ id: e.id, from: e.fromNode, to: e.toNode, ...(e.label ? { label: e.label } : {}) })),
    };
    if (!p.added.length && !p.arrows.length) return { ...report, changed: false, hash: detail.hash };
    try {
      const { canvas } = lib.canvases.save(slug, p.doc, { baseHash: detail.hash, message: `add ${countParts(p.added.length, p.arrows.length)} to canvas “${detail.name}”` }, ctx.author);
      return { ...report, changed: true, hash: canvas.hash };
    } catch (e) {
      if (e instanceof CanvasConflictError && attempt < 3) continue;
      if (e instanceof CanvasConflictError) throw new Error(`Canvas "${detail.name}" kept changing while saving. Try again.`);
      throw e;
    }
  }
}

export interface RemoveFromCanvasInput {
  canvas: string;
  cards?: string[];
  arrows?: string[];
}

/** Like `findCard`, but refuses a name that fits several cards: removing the wrong copy loses something. */
function findCardToRemove(lib: Library, detail: CanvasDetail, ref: string): CanvasNode {
  const node = findCard(lib, detail, ref);
  if (node.id === ref.trim() || !isKnownCanvasNode(node)) return node;
  const same = detail.doc.nodes.filter((n) => {
    if (!isKnownCanvasNode(n) || n.type !== node.type) return false;
    if (n.type === 'file') return n.file === node.file;
    if (n.type === 'group') return groupLabel(n).toLowerCase() === groupLabel(node).toLowerCase();
    return textOf(n).trim().toLowerCase() === textOf(node).trim().toLowerCase();
  });
  if (same.length > 1) throw new Error(`"${ref}" matches ${same.length} cards on canvas "${detail.name}": ${same.map((n) => n.id).join(', ')}. Give the id of the one to remove.`);
  return node;
}

/** Take cards, group frames and arrows off a canvas. The library items the cards show are not touched. */
export async function removeFromCanvas(ctx: CanvasToolContext, input: RemoveFromCanvasInput) {
  const cardRefs = input.cards ?? [];
  const arrowRefs = input.arrows ?? [];
  if (!cardRefs.length && !arrowRefs.length) throw new Error('Give at least one card or arrow to remove.');
  const lib = ctx.lib();
  const slug = findCanvas(lib, input.canvas);
  // As in addToCanvas: when the file changed since it was read, plan again on the new version.
  for (let attempt = 0; ; attempt++) {
    const detail = lib.canvases.get(slug);
    const { doc } = detail;
    const cardIds = new Set(cardRefs.map((ref) => findCardToRemove(lib, detail, ref).id));
    const arrowIds = new Set(arrowRefs.map((ref) => ref.trim()));
    for (const id of arrowIds) if (!doc.edges.some((e) => e.id === id)) throw new Error(`No arrow on canvas "${detail.name}" has the id "${id}". Use an arrow id from get_canvas.`);
    // An arrow goes with the card at either end, as in the app.
    const goes = (e: CanvasEdge) => arrowIds.has(e.id) || cardIds.has(e.fromNode) || cardIds.has(e.toNode);
    const next: CanvasDocument = { ...doc, nodes: doc.nodes.filter((n) => !cardIds.has(n.id)), edges: doc.edges.filter((e) => !goes(e)) };
    const before = describeCanvas(detail);
    const removedArrows = before.arrows.filter((_, i) => goes(doc.edges[i]));

    // Text cards live only in this file: commit it as it is, so they can be brought back.
    if (lib.git && !(await lib.git.snapshot([detail.path], `edit canvas “${detail.name}”`))) {
      throw new Error(`Couldn't commit canvas "${detail.name}" to git first, so nothing was removed. Try again.`);
    }
    try {
      const { canvas } = lib.canvases.save(slug, next, { baseHash: detail.hash, message: `remove ${countParts(cardIds.size, removedArrows.length)} from canvas “${detail.name}”` }, ctx.author);
      return {
        canvas: slug,
        name: detail.name,
        removed: doc.nodes.filter((n) => cardIds.has(n.id)).map((n) => ({ id: n.id, card: cardTitle(n, detail.items) })),
        removed_arrows: removedArrows.map((a) => ({ id: a.id, reads: a.reads })),
        hash: canvas.hash,
      };
    } catch (e) {
      if (e instanceof CanvasConflictError && attempt < 3) continue;
      if (e instanceof CanvasConflictError) throw new Error(`Canvas "${detail.name}" kept changing while saving. Try again.`);
      throw e;
    }
  }
}

export async function deleteCanvas(ctx: CanvasToolContext, input: { canvas: string; base_hash: string }) {
  const lib = ctx.lib();
  const slug = findCanvas(lib, input.canvas);
  const read = () => {
    const detail = lib.canvases.get(slug);
    if (detail.hash !== input.base_hash) throw new Error(`Canvas "${detail.name}" is not the version you read (current hash ${detail.hash}). Call get_canvas again, check it is still the one to delete, and retry with the new hash.`);
    return detail;
  };
  await commitBeforeDelete(lib, [read().path]);
  const detail = read(); // it may have changed while git ran
  lib.canvases.delete(slug, ctx.author);
  await lib.git?.flush();
  return { deleted: true, slug, name: detail.name, path: detail.path, cards: detail.doc.nodes.length, arrows: detail.doc.edges.length, note: DELETED_NOTE };
}

export const DELETED_NOTE = "The last version is in the library's git history, so the owner can bring it back.";

/** Agents may only delete what git can bring back: commit the files as they are, or refuse. */
export async function commitBeforeDelete(lib: Library, paths: string[]) {
  if (!lib.git) throw new Error("Git history is off for this library, so this couldn't be undone. Ask the owner to delete it in the app.");
  if (!(await lib.git.snapshot(paths))) throw new Error("Couldn't commit the current version to git first, so nothing was deleted. Try again, or ask the owner to delete it in the app.");
}

export function registerCanvasTools(server: McpServer, ctx: CanvasToolContext) {
  server.registerTool(
    'list_canvases',
    {
      title: 'List canvases',
      description: 'Every canvas (a board of library items, text cards, groups and labelled arrows) with its name, slug, card and arrow counts and when it was last edited.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async () =>
      ctx.json(
        ctx
          .lib()
          .canvases.list({ author: ctx.author })
          .map((c) => ({ slug: c.slug, name: c.name, path: c.path, nodes: c.nodeCount, arrows: c.edgeCount, updated: c.updated })),
      ),
    ),
  );

  server.registerTool(
    'get_canvas',
    {
      title: 'Read a canvas',
      description:
        'Read one canvas by slug or name: its cards (with the library item each one shows: slug, title, type, why), text cards, links, groups with the cards inside them, and arrows with their labels spelled out ("A → Supports → B"). Positions are in canvas pixels; card ids are what add_to_canvas `connect` and `near` and remove_from_canvas accept. `hash` is what delete_canvas needs.',
      inputSchema: { canvas: z.string().min(1).describe('Canvas slug or name, from list_canvases') },
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async ({ canvas }: { canvas: string }) => {
      const lib = ctx.lib();
      return ctx.json(describeCanvas(lib.canvases.get(findCanvas(lib, canvas))));
    }),
  );

  server.registerTool(
    'add_to_canvas',
    {
      title: 'Add to a canvas',
      description:
        "Place library items and/or text cards on a canvas, in a free spot that overlaps nothing: next to the card they connect to (or `near`), else near the middle. Optionally join each new card to existing cards with a labelled arrow. Items already on the canvas are not added twice (they are reported in already_on_canvas, and arrows still reach them). Committed to git under your agent name; an open canvas page shows the change.",
      inputSchema: {
        canvas: z.string().min(1).describe('Canvas slug or name, from list_canvases'),
        cards: z
          .array(
            z.object({
              item: z.string().optional().describe('A library item: id, slug, title or [[link]]'),
              text: z.string().max(MAX_TEXT_CARD).optional().describe('Markdown for a text card (may contain [[links]])'),
              color: z.string().optional().describe('Preset "1"–"6" (red, orange, yellow, green, cyan, purple) or a hex colour'),
            }),
          )
          .min(1)
          .max(MAX_ADD_CARDS)
          .describe('Each card is { item } or { text }'),
        connect: z
          .array(
            z.object({
              card: z.string().min(1).describe('An existing card: its id from get_canvas, the slug of an item on the canvas, a group label or a text card’s text'),
              label: z.string().max(MAX_ARROW_LABEL).optional().describe('Arrow label, e.g. "Supports", "Derives from", "Example of"'),
              direction: z.enum(DIRECTIONS).optional().describe('existing_to_new (default) points the arrow at the new card'),
            }),
          )
          .max(10)
          .optional()
          .describe('Join every new card to these existing cards with an arrow'),
        near: z.string().optional().describe('An existing card to place the new ones next to (defaults to the first connect card)'),
      },
    },
    ctx.guard(async (input: AddToCanvasInput) => ctx.json(addToCanvas(ctx, input))),
  );

  server.registerTool(
    'remove_from_canvas',
    {
      title: 'Remove from a canvas',
      description:
        'Take cards, groups and/or arrows off a canvas when the owner asks you to. Library items stay in Cabinet: only their card goes. Arrows joined to a removed card go with it. Removing a group removes only its frame; to remove its cards too, list their ids (get_canvas gives them in groups[].cards). Call get_canvas first and use its ids. Committed to git under your agent name.',
      inputSchema: {
        canvas: z.string().min(1).describe('Canvas slug or name, from list_canvases'),
        cards: z.array(z.string().min(1)).max(MAX_REMOVE).optional().describe('Cards or groups: an id from get_canvas, the slug of an item on the canvas, a group label or a text card’s text'),
        arrows: z.array(z.string().min(1)).max(MAX_REMOVE).optional().describe('Arrow ids from get_canvas'),
      },
      annotations: { destructiveHint: true },
    },
    ctx.guard(async (input: RemoveFromCanvasInput) => ctx.json(await removeFromCanvas(ctx, input))),
  );

  server.registerTool(
    'delete_canvas',
    {
      title: 'Delete a canvas',
      description:
        'Delete a whole canvas, only when the owner asks for that canvas to be deleted. The library items on it stay in Cabinet; its text cards and arrows go with it. Needs base_hash from get_canvas and is refused if the canvas changed since. It stays recoverable from git history.',
      inputSchema: {
        canvas: z.string().min(1).describe('Canvas slug or name, from list_canvases'),
        base_hash: z.string().min(1).describe('`hash` from get_canvas'),
      },
      annotations: { destructiveHint: true },
    },
    ctx.guard(async (input: { canvas: string; base_hash: string }) => ctx.json(await deleteCanvas(ctx, input))),
  );
}
