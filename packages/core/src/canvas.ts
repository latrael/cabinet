// JSON Canvas 1.0 (https://jsoncanvas.org): types, parsing, validation and deterministic
// serialisation. Pure module (no Node imports) so the web app can use it too.
//
// Round-trip rule: properties Cabinet does not know about, on the document, on nodes and on
// edges, are kept exactly as they were, so a canvas edited in Obsidian or Knovum loses nothing
// when Cabinet saves it.

import { rewriteLinks } from './links.ts';
import type { ItemType, Status } from './types.ts';

// ------------------------------------------------------------------ limits and folder

/** Folder (relative to the library root) that holds `<slug>.canvas` files. */
export const CANVAS_FOLDER = 'canvases';
export const CANVAS_EXTENSION = '.canvas';
/** Largest canvas file Cabinet will write or accept, in bytes of serialised JSON. */
export const MAX_CANVAS_BYTES = 2 * 1024 * 1024;
/** Most nodes a canvas may hold. */
export const MAX_CANVAS_NODES = 5000;
/** Name used for the canvas seeded into a library that has none yet. */
export const DEFAULT_CANVAS_NAME = 'Main';

// ------------------------------------------------------------------ types

export const CANVAS_NODE_TYPES = ['text', 'file', 'link', 'group'] as const;
export type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[number];

export const CANVAS_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type CanvasSide = (typeof CANVAS_SIDES)[number];

export const CANVAS_ENDS = ['none', 'arrow'] as const;
export type CanvasEnd = (typeof CANVAS_ENDS)[number];

export const CANVAS_BACKGROUND_STYLES = ['cover', 'ratio', 'repeat'] as const;
export type CanvasBackgroundStyle = (typeof CANVAS_BACKGROUND_STYLES)[number];

/**
 * Cabinet-only display styles for `text` nodes, stored as `cabinetStyle`.
 * `plain` is free text without a card. Other tools ignore it and show a normal card.
 */
export const CABINET_TEXT_STYLES = ['plain'] as const;
export type CabinetTextStyle = (typeof CABINET_TEXT_STYLES)[number];

/** A preset colour `"1"`–`"6"` (red, orange, yellow, green, cyan, purple) or a hex colour like `"#1d3f6e"`. */
export type CanvasColor = string;

interface CanvasNodeBase {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor;
  /** Properties from other tools, preserved untouched. */
  [key: string]: unknown;
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: 'text';
  /** Markdown text. */
  text: string;
  cabinetStyle?: CabinetTextStyle;
}

/** A file in the library. For a Cabinet item, `file` is the path of its `.md` file, e.g. `sources/paper-lamps.md`. */
export interface CanvasFileNode extends CanvasNodeBase {
  type: 'file';
  file: string;
  /** Heading or block inside the file, starting with `#`. */
  subpath?: string;
}

/** A bare URL that is not saved in the library. */
export interface CanvasLinkNode extends CanvasNodeBase {
  type: 'link';
  url: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
  type: 'group';
  label?: string;
  background?: string;
  backgroundStyle?: CanvasBackgroundStyle;
}

/** The four node types JSON Canvas 1.0 defines. */
export type CanvasKnownNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

/**
 * A node whose `type` is not one JSON Canvas 1.0 defines (written by another tool or a newer
 * spec). It is kept exactly as it was; the page shows it as a plain card. Only `id`, `x`, `y`,
 * `width` and `height` are checked.
 */
export interface CanvasUnknownNode {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Everything else, untouched (including `color`, which is not checked here). */
  [key: string]: unknown;
}

/**
 * Any node. Because `CanvasUnknownNode.type` is a plain string, comparing `node.type` does not
 * narrow the union: use `isKnownCanvasNode(node)` first, then switch on `node.type`.
 */
export type CanvasNode = CanvasKnownNode | CanvasUnknownNode;

export function isKnownCanvasNode(node: CanvasNode): node is CanvasKnownNode {
  return (CANVAS_NODE_TYPES as readonly string[]).includes(node.type);
}

export function isUnknownCanvasNode(node: CanvasNode): node is CanvasUnknownNode {
  return !isKnownCanvasNode(node);
}

// ------------------------------------------------------------------ display geometry

/** Smallest size a node is drawn at (and can be resized to), by type. */
export function canvasMinSize(node: CanvasNode): { width: number; height: number } {
  if (!isKnownCanvasNode(node)) return { width: 120, height: 48 };
  switch (node.type) {
    case 'file':
    case 'link':
      return { width: 160, height: 72 };
    case 'text':
      return node.cabinetStyle === 'plain' ? { width: 120, height: 32 } : { width: 120, height: 48 };
    case 'group':
      return { width: 120, height: 80 };
  }
}

/**
 * The box a node is drawn, hit-tested, connected and laid out with: its stored geometry, with
 * `width` and `height` raised to the type's minimum. Files from other tools may hold zero,
 * negative or tiny sizes; they are kept as they are on disk (round-trip rule) and only drawn
 * bigger. Use this, never `node.width`/`node.height`, wherever geometry is read.
 */
export function canvasDisplayBox(node: CanvasNode): { x: number; y: number; width: number; height: number } {
  const min = canvasMinSize(node);
  const clamp = (v: number, lo: number) => (Number.isFinite(v) && v > lo ? v : lo);
  return { x: node.x, y: node.y, width: clamp(node.width, min.width), height: clamp(node.height, min.height) };
}

/** Is a node stored smaller than it is drawn (see `canvasDisplayBox`)? */
export function canvasNodeUndersized(node: CanvasNode): boolean {
  const box = canvasDisplayBox(node);
  return box.width !== node.width || box.height !== node.height;
}

/** An arrow between two nodes. `toEnd` defaults to `arrow` and `fromEnd` to `none`. */
export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: CanvasColor;
  label?: string;
  [key: string]: unknown;
}

/** A whole `.canvas` file. Nodes are in z-order (first is drawn at the back), which is also creation order. */
export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /**
   * Cabinet-only: the display name chosen in the app. The server owns this field (set on create and
   * rename, carried over on save). When absent, the name comes from the file name.
   */
  cabinetName?: string;
  /**
   * Cabinet-only: when true, arrows between two library items are mirrored into the notes as
   * `[[links]]` (see `canvasItemLinks`). The server owns this field like `cabinetName`.
   */
  cabinetLinkNotes?: boolean;
  [key: string]: unknown;
}

// ------------------------------------------------------------------ API shapes (shared by server and web)

/** Summary of a library item for a `file` node. Keyed by the node's `file` path in `CanvasDetail.items`. */
export interface CanvasItemRef {
  path: string;
  missing: false;
  id: string;
  slug: string;
  type: ItemType;
  kind?: string;
  title: string;
  status: Status;
  updated: string;
  why?: string;
  excerpt?: string;
  cover?: string;
  attachment?: string;
  url?: string;
  site?: string;
}

/** A `file` node whose path is not a library item: the item was deleted or moved outside the app, or it is a plain file. */
export interface CanvasMissingRef {
  path: string;
  missing: true;
  /** True when a file exists at the path but it is not an indexed item (e.g. an image placed by Obsidian). */
  exists: boolean;
}

export type CanvasFileRef = CanvasItemRef | CanvasMissingRef;

/** One canvas file, as served by `GET /api/canvases/:slug`. */
export interface CanvasMeta {
  slug: string;
  name: string;
  /** Library-relative path, e.g. `canvases/main.canvas`. */
  path: string;
  /** File modification time, ISO 8601. */
  updated: string;
  /** sha1 of the file bytes. Send it back as `baseHash` when saving. */
  hash: string;
}

export interface CanvasDetail extends CanvasMeta {
  doc: CanvasDocument;
  /** Every `file` node's target, keyed by path. The page renders cards from this; item data is never copied into the file. */
  items: Record<string, CanvasFileRef>;
}

/** Schematic preview for a list tile: boxes and lines, nothing rendered. */
export interface CanvasPreview {
  /** Bounding box of all nodes, or null for an empty canvas. */
  bounds: { x: number; y: number; width: number; height: number } | null;
  /** `type` may be one Cabinet does not know (see `CanvasUnknownNode`). */
  nodes: Array<{ id: string; type: string; x: number; y: number; width: number; height: number; color?: CanvasColor }>;
  edges: Array<{ fromNode: string; toNode: string }>;
}

export interface CanvasSummary {
  slug: string;
  name: string;
  path: string;
  updated: string;
  nodeCount: number;
  edgeCount: number;
  preview: CanvasPreview;
}

/** A canvas that shows a library item, as served by `GET /api/items/:id/canvases`. */
export interface ItemCanvasRef {
  slug: string;
  name: string;
  /** Library-relative path of the canvas file. */
  path: string;
  /** Ids of the `file` nodes that point at the item, in node order. */
  nodeIds: string[];
}

/** `data` of a `LibraryEvent` with `kind: 'canvas'`. */
export interface CanvasEventData {
  change: 'created' | 'updated' | 'deleted' | 'renamed';
  slug: string;
  /** Previous slug, for `renamed`. */
  oldSlug?: string;
}

// ------------------------------------------------------------------ errors

export type CanvasErrorCode = 'malformed_json' | 'invalid' | 'too_large' | 'too_many_nodes' | 'unsafe_path';

/** A canvas document or file path that Cabinet refuses to read or write. Nothing is written when this is thrown. */
export class CanvasValidationError extends Error {
  code: CanvasErrorCode;
  /** Individual problems, for display. The message summarises them. */
  issues: string[];
  constructor(code: CanvasErrorCode, issues: string[] | string) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(list.length === 1 ? list[0] : `${list[0]} (and ${list.length - 1} more problem${list.length > 2 ? 's' : ''})`);
    this.name = 'CanvasValidationError';
    this.code = code;
    this.issues = list;
  }
}

// ------------------------------------------------------------------ paths and names

/** Library-relative path of a canvas slug. */
export function canvasPath(slug: string): string {
  return `${CANVAS_FOLDER}/${slug}${CANVAS_EXTENSION}`;
}

/** True for `canvases/<name>.canvas` (directly in the folder, no hidden files). */
export function isCanvasPath(rel: string): boolean {
  const parts = rel.split('/');
  if (parts.length !== 2 || parts[0] !== CANVAS_FOLDER) return false;
  const file = parts[1];
  return file.toLowerCase().endsWith(CANVAS_EXTENSION) && file.length > CANVAS_EXTENSION.length && !file.startsWith('.');
}

/** Slug of a canvas path, or null when it is not a canvas path. */
export function canvasSlugFromPath(rel: string): string | null {
  return isCanvasPath(rel) ? rel.slice(CANVAS_FOLDER.length + 1, -CANVAS_EXTENSION.length) : null;
}

/**
 * Check a slug taken from a URL or file name. Files placed by other tools may have any name
 * (`My board.canvas`), so this only rejects what could escape the folder.
 */
export function assertCanvasSlug(slug: string): void {
  if (
    !slug ||
    slug.length > 200 ||
    slug.includes('/') ||
    slug.includes('\\') ||
    slug.includes('\0') ||
    slug.startsWith('.') ||
    slug.split(/[\\/]/).includes('..')
  ) {
    throw new CanvasValidationError('unsafe_path', `Not a valid canvas name: ${JSON.stringify(slug)}. Canvases live directly in ${CANVAS_FOLDER}/.`);
  }
}

/** "listening-room" → "Listening room". Names that are not slugs are returned as they are. */
export function canvasNameFromSlug(slug: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return slug;
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Display name of a canvas: its `cabinetName`, else derived from the slug. */
export function canvasName(doc: CanvasDocument, slug: string): string {
  return typeof doc.cabinetName === 'string' && doc.cabinetName.trim() ? doc.cabinetName.trim() : canvasNameFromSlug(slug);
}

/** A `file` node path must stay inside the library: relative, forward slashes, no `..`. */
export function isSafeLibraryPath(p: string): boolean {
  if (!p || p.startsWith('/') || p.includes('\\') || p.includes('\0') || /^[a-zA-Z]:/.test(p)) return false;
  return !p.split('/').some((seg) => seg === '..' || seg === '');
}

// ------------------------------------------------------------------ validation

export function emptyCanvas(): CanvasDocument {
  return { nodes: [], edges: [] };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

export interface ValidateCanvasResult {
  doc: CanvasDocument;
  /** Ids of edges removed because a node they connect does not exist. */
  droppedEdges: string[];
}

/**
 * Check a parsed value against JSON Canvas 1.0 plus Cabinet's limits, and return a clean copy.
 * Throws `CanvasValidationError` listing every problem. Edges pointing at missing nodes are
 * dropped (and reported) rather than rejected.
 */
export function validateCanvas(value: unknown): ValidateCanvasResult {
  if (!isRecord(value)) throw new CanvasValidationError('invalid', 'A canvas must be a JSON object with "nodes" and "edges"');
  const issues: string[] = [];
  const rawNodes = value.nodes ?? [];
  const rawEdges = value.edges ?? [];
  if (!Array.isArray(rawNodes)) issues.push('"nodes" must be an array');
  if (!Array.isArray(rawEdges)) issues.push('"edges" must be an array');
  if (issues.length) throw new CanvasValidationError('invalid', issues);
  const nodesIn = rawNodes as unknown[];
  const edgesIn = rawEdges as unknown[];
  if (nodesIn.length > MAX_CANVAS_NODES) {
    throw new CanvasValidationError('too_many_nodes', `A canvas can hold at most ${MAX_CANVAS_NODES.toLocaleString('en')} cards; this one has ${nodesIn.length.toLocaleString('en')}`);
  }
  if (value.cabinetName !== undefined && typeof value.cabinetName !== 'string') issues.push('"cabinetName" must be a string');
  if (value.cabinetLinkNotes !== undefined && typeof value.cabinetLinkNotes !== 'boolean') issues.push('"cabinetLinkNotes" must be true or false');

  const nodes: CanvasNode[] = [];
  const nodeIds = new Set<string>();
  let unsafe = false;
  nodesIn.forEach((raw, i) => {
    const where = `nodes[${i}]`;
    if (!isRecord(raw)) {
      issues.push(`${where} must be an object`);
      return;
    }
    const id = raw.id;
    const label = typeof id === 'string' && id ? `node "${id}"` : where;
    if (typeof id !== 'string' || !id) issues.push(`${where} needs a non-empty string "id"`);
    else if (nodeIds.has(id)) issues.push(`Duplicate node id "${id}"`);
    else nodeIds.add(id);
    if (typeof raw.type !== 'string' || !raw.type) issues.push(`${label} needs a non-empty string "type"`);
    for (const k of ['x', 'y', 'width', 'height'] as const) {
      if (typeof raw[k] !== 'number' || !Number.isFinite(raw[k])) issues.push(`${label} needs a number "${k}"`);
    }
    // Unknown node types (other tools, newer spec versions) are kept as they are; only the
    // geometry above is checked so the page can draw them as plain cards.
    const known = oneOf(CANVAS_NODE_TYPES, raw.type);
    if (known && raw.color !== undefined && typeof raw.color !== 'string') issues.push(`${label} "color" must be a string`);
    switch (raw.type) {
      case 'text':
        if (typeof raw.text !== 'string') issues.push(`${label} needs a string "text"`);
        if (raw.cabinetStyle !== undefined && !oneOf(CABINET_TEXT_STYLES, raw.cabinetStyle)) issues.push(`${label} has unknown cabinetStyle ${JSON.stringify(raw.cabinetStyle)}`);
        break;
      case 'file':
        if (typeof raw.file !== 'string' || !raw.file) issues.push(`${label} needs a string "file"`);
        else if (!isSafeLibraryPath(raw.file)) {
          unsafe = true;
          issues.push(`${label} points outside the library: ${JSON.stringify(raw.file)}`);
        }
        if (raw.subpath !== undefined && typeof raw.subpath !== 'string') issues.push(`${label} "subpath" must be a string`);
        break;
      case 'link':
        if (typeof raw.url !== 'string') issues.push(`${label} needs a string "url"`);
        break;
      case 'group':
        if (raw.label !== undefined && typeof raw.label !== 'string') issues.push(`${label} "label" must be a string`);
        if (raw.background !== undefined && typeof raw.background !== 'string') issues.push(`${label} "background" must be a string`);
        if (raw.backgroundStyle !== undefined && !oneOf(CANVAS_BACKGROUND_STYLES, raw.backgroundStyle)) issues.push(`${label} has unknown backgroundStyle ${JSON.stringify(raw.backgroundStyle)}`);
        break;
    }
    nodes.push({ ...raw } as CanvasNode);
  });

  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  const droppedEdges: string[] = [];
  edgesIn.forEach((raw, i) => {
    const where = `edges[${i}]`;
    if (!isRecord(raw)) {
      issues.push(`${where} must be an object`);
      return;
    }
    const id = raw.id;
    const label = typeof id === 'string' && id ? `edge "${id}"` : where;
    const before = issues.length;
    if (typeof id !== 'string' || !id) issues.push(`${where} needs a non-empty string "id"`);
    else if (edgeIds.has(id)) issues.push(`Duplicate edge id "${id}"`);
    else edgeIds.add(id);
    for (const k of ['fromNode', 'toNode'] as const) {
      if (typeof raw[k] !== 'string' || !raw[k]) issues.push(`${label} needs a string "${k}"`);
    }
    const ok = issues.length === before;
    for (const k of ['fromSide', 'toSide'] as const) {
      if (raw[k] !== undefined && !oneOf(CANVAS_SIDES, raw[k])) issues.push(`${label} "${k}" must be top, right, bottom or left`);
    }
    for (const k of ['fromEnd', 'toEnd'] as const) {
      if (raw[k] !== undefined && !oneOf(CANVAS_ENDS, raw[k])) issues.push(`${label} "${k}" must be none or arrow`);
    }
    if (raw.color !== undefined && typeof raw.color !== 'string') issues.push(`${label} "color" must be a string`);
    if (raw.label !== undefined && typeof raw.label !== 'string') issues.push(`${label} "label" must be a string`);
    if (!ok) return;
    if (!nodeIds.has(raw.fromNode as string) || !nodeIds.has(raw.toNode as string)) {
      droppedEdges.push(id as string);
      return;
    }
    edges.push({ ...raw } as CanvasEdge);
  });

  if (issues.length) throw new CanvasValidationError(unsafe ? 'unsafe_path' : 'invalid', issues);
  return { doc: { ...value, nodes, edges } as CanvasDocument, droppedEdges };
}

/** Parse and validate the text of a `.canvas` file. An empty file is an empty canvas. */
export function parseCanvas(text: string): ValidateCanvasResult {
  if (utf8Length(text) > MAX_CANVAS_BYTES) throw tooLarge(utf8Length(text));
  if (!text.trim()) return { doc: emptyCanvas(), droppedEdges: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new CanvasValidationError('malformed_json', `The canvas is not valid JSON: ${(e as Error).message}`);
  }
  return validateCanvas(value);
}

// ------------------------------------------------------------------ serialisation

const DOC_KEYS = ['nodes', 'edges'];
const NODE_KEYS = ['id', 'type', 'text', 'file', 'subpath', 'url', 'label', 'background', 'backgroundStyle', 'x', 'y', 'width', 'height', 'color', 'cabinetStyle'];
const EDGE_KEYS = ['id', 'fromNode', 'fromSide', 'fromEnd', 'toNode', 'toSide', 'toEnd', 'color', 'label'];

/** Known keys first in a fixed order, then unknown keys in their original order. Undefined values are left out. */
function ordered(obj: Record<string, unknown>, known: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of known) if (obj[k] !== undefined) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out) && obj[k] !== undefined) out[k] = obj[k];
  return out;
}

/**
 * Deterministic file text for small git diffs: two-space indent, stable key order, nodes and
 * edges in array order, trailing newline. Does not validate; call `validateCanvas` first.
 */
export function serializeCanvas(doc: CanvasDocument): string {
  const out = ordered(doc, DOC_KEYS);
  out.nodes = (doc.nodes ?? []).map((n) => ordered(n, NODE_KEYS));
  out.edges = (doc.edges ?? []).map((e) => ordered(e, EDGE_KEYS));
  return JSON.stringify(out, null, 2) + '\n';
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

function tooLarge(bytes: number): CanvasValidationError {
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  return new CanvasValidationError('too_large', `The canvas is ${mb(bytes)}; the limit is ${mb(MAX_CANVAS_BYTES)}`);
}

/** Serialise and enforce the size limit. Throws `CanvasValidationError` with code `too_large`. */
export function serializeCanvasChecked(doc: CanvasDocument): string {
  const text = serializeCanvas(doc);
  const bytes = utf8Length(text);
  if (bytes > MAX_CANVAS_BYTES) throw tooLarge(bytes);
  return text;
}

// ------------------------------------------------------------------ helpers for the app

/** Distinct `file` paths referenced by the canvas, in node order. */
export function canvasFilePaths(doc: CanvasDocument): string[] {
  const seen = new Set<string>();
  for (const n of doc.nodes) if (isKnownCanvasNode(n) && n.type === 'file' && typeof n.file === 'string') seen.add(n.file);
  return [...seen];
}

/** Ids of the `file` nodes for each path the canvas shows, in node order. */
export function canvasFileNodes(doc: CanvasDocument): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of doc.nodes) {
    if (!isKnownCanvasNode(n) || n.type !== 'file' || typeof n.file !== 'string') continue;
    const ids = out.get(n.file);
    if (ids) ids.push(n.id);
    else out.set(n.file, [n.id]);
  }
  return out;
}

/** Point every `file` node at `from` to `to`. Returns the number of nodes changed; mutates `doc`. */
export function rewriteCanvasFilePaths(doc: CanvasDocument, from: string, to: string): number {
  let n = 0;
  for (const node of doc.nodes) {
    if (isKnownCanvasNode(node) && node.type === 'file' && node.file === from) {
      node.file = to;
      n++;
    }
  }
  return n;
}

/**
 * Point `[[links]]` in text nodes that name one of `fromKeys` (an item's old slug or title) at
 * `toSlug`, keeping headings and aliases. Returns the number of links changed; mutates `doc`.
 */
export function rewriteCanvasLinks(doc: CanvasDocument, fromKeys: string[], toSlug: string): number {
  let n = 0;
  for (const node of doc.nodes) {
    if (!isKnownCanvasNode(node) || node.type !== 'text' || typeof node.text !== 'string' || !node.text.includes('[[')) continue;
    const r = rewriteLinks(node.text, fromKeys, toSlug);
    if (r.count) {
      node.text = r.text;
      n += r.count;
    }
  }
  return n;
}

/** An arrow between two library files on a canvas, as mirrored into notes (#48). */
export interface CanvasItemLink {
  /** Library path of the node the arrow starts from. */
  from: string;
  /** Library path of the node the arrow ends at. */
  to: string;
  /** The arrow points at `to` (the JSON Canvas default). */
  forward: boolean;
  /** The arrow points back at `from`. */
  back: boolean;
  /** The arrow's label on one line, if any. */
  label?: string;
}

/**
 * Arrows whose both ends are `file` nodes on different files, in edge order. An arrow with no
 * heads counts as pointing forward, so every connection is mirrored somewhere.
 */
export function canvasItemLinks(doc: CanvasDocument): CanvasItemLink[] {
  const files = new Map<string, string>();
  for (const n of doc.nodes) if (isKnownCanvasNode(n) && n.type === 'file' && typeof n.file === 'string') files.set(n.id, n.file);
  const out: CanvasItemLink[] = [];
  for (const e of doc.edges) {
    const from = files.get(e.fromNode);
    const to = files.get(e.toNode);
    if (!from || !to || from === to) continue;
    const back = e.fromEnd === 'arrow';
    const forward = e.toEnd !== 'none' || !back;
    const label = typeof e.label === 'string' ? e.label.replace(/\s+/g, ' ').trim() : '';
    out.push(label ? { from, to, forward, back, label } : { from, to, forward, back });
  }
  return out;
}

const PREVIEW_NODE_LIMIT = 80;

/** Schematic preview for a list tile (first 80 nodes and the edges between them). */
export function canvasPreview(doc: CanvasDocument): CanvasPreview {
  if (!doc.nodes.length) return { bounds: null, nodes: [], edges: [] };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const boxes = doc.nodes.map(canvasDisplayBox);
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  const nodes = doc.nodes.slice(0, PREVIEW_NODE_LIMIT).map((n, i) => {
    const box: CanvasPreview['nodes'][number] = { id: n.id, type: n.type, ...boxes[i] };
    if (typeof n.color === 'string') box.color = n.color;
    return box;
  });
  const shown = new Set(nodes.map((n) => n.id));
  const edges = doc.edges.filter((e) => shown.has(e.fromNode) && shown.has(e.toNode)).map((e) => ({ fromNode: e.fromNode, toNode: e.toNode }));
  return { bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, nodes, edges };
}
