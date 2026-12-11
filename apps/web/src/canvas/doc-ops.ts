// Pure, immutable operations on a JSON Canvas document. Every function returns a new document
// (or the same one when nothing changed) and never mutates its input, so the undo stack can
// keep snapshots cheaply.

import { isKnownCanvasNode, type CanvasDocument, type CanvasEdge, type CanvasNode } from '@cabinet/core/canvas';
import { center, containsPoint, displayBox, sizeFix, type Box } from './geometry.ts';

/** A random 16-hex-digit id, the form Obsidian uses for canvas nodes and edges. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type NodePatch = Partial<Omit<CanvasNode, 'id'>> & Record<string, unknown>;
export type EdgePatch = Partial<Omit<CanvasEdge, 'id'>>;

/** Nodes and the edges between them, detached from a document (clipboard, duplicate). */
export interface CanvasFragment {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/** The box a node is drawn and hit-tested with (see `displayBox`: sizes below the minimum are raised). */
export function nodeBox(node: CanvasNode): Box {
  return displayBox(node);
}

export function isGroup(node: CanvasNode): boolean {
  return isKnownCanvasNode(node) && node.type === 'group';
}

export function addNodes(doc: CanvasDocument, nodes: CanvasNode[], edges: CanvasEdge[] = []): CanvasDocument {
  if (!nodes.length && !edges.length) return doc;
  // Groups go behind everything so they never cover cards (JSON Canvas draws in array order).
  const groups = nodes.filter(isGroup);
  const rest = nodes.filter((n) => !isGroup(n));
  return { ...doc, nodes: [...groups, ...doc.nodes, ...rest], edges: [...doc.edges, ...edges] };
}

/** Shallow-merge a patch into each listed node. Unknown ids are ignored. */
export function updateNodes(doc: CanvasDocument, patches: ReadonlyMap<string, NodePatch> | Record<string, NodePatch>): CanvasDocument {
  const map = patches instanceof Map ? patches : new Map(Object.entries(patches));
  if (!map.size) return doc;
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    const patch = map.get(n.id);
    if (!patch) return n;
    changed = true;
    return { ...n, ...patch, id: n.id } as CanvasNode;
  });
  return changed ? { ...doc, nodes } : doc;
}

export function moveNodes(doc: CanvasDocument, ids: Iterable<string>, dx: number, dy: number): CanvasDocument {
  if (!dx && !dy) return doc;
  const set = new Set(ids);
  const patches = new Map<string, NodePatch>();
  // A card stored smaller than it is drawn gets its drawn size written once it is moved.
  for (const n of doc.nodes) if (set.has(n.id)) patches.set(n.id, { x: Math.round(n.x + dx), y: Math.round(n.y + dy), ...sizeFix(n) });
  return updateNodes(doc, patches);
}

/** Remove nodes and every edge that touches them. */
export function removeNodes(doc: CanvasDocument, ids: Iterable<string>): CanvasDocument {
  const set = new Set(ids);
  if (!set.size) return doc;
  const nodes = doc.nodes.filter((n) => !set.has(n.id));
  if (nodes.length === doc.nodes.length) return doc;
  return { ...doc, nodes, edges: doc.edges.filter((e) => !set.has(e.fromNode) && !set.has(e.toNode)) };
}

export function addEdges(doc: CanvasDocument, edges: CanvasEdge[]): CanvasDocument {
  if (!edges.length) return doc;
  const ids = new Set(doc.nodes.map((n) => n.id));
  const valid = edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
  return valid.length ? { ...doc, edges: [...doc.edges, ...valid] } : doc;
}

export function updateEdges(doc: CanvasDocument, patches: ReadonlyMap<string, EdgePatch> | Record<string, EdgePatch>): CanvasDocument {
  const map = patches instanceof Map ? patches : new Map(Object.entries(patches));
  if (!map.size) return doc;
  let changed = false;
  const edges = doc.edges.map((e) => {
    const patch = map.get(e.id);
    if (!patch) return e;
    changed = true;
    return { ...e, ...patch, id: e.id } as CanvasEdge;
  });
  return changed ? { ...doc, edges } : doc;
}

export function removeEdges(doc: CanvasDocument, ids: Iterable<string>): CanvasDocument {
  const set = new Set(ids);
  const edges = doc.edges.filter((e) => !set.has(e.id));
  return edges.length === doc.edges.length ? doc : { ...doc, edges };
}

/** Ids of the nodes whose centre is inside a group's frame (the group itself excluded). They move with it. */
export function nodesInside(doc: CanvasDocument, group: CanvasNode): string[] {
  const frame = nodeBox(group);
  return doc.nodes.filter((n) => n.id !== group.id && containsPoint(frame, center(nodeBox(n)))).map((n) => n.id);
}

/** The listed nodes plus, for each group among them, the nodes inside it. */
export function withGroupContents(doc: CanvasDocument, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (const n of doc.nodes) if (out.has(n.id) && isGroup(n)) for (const id of nodesInside(doc, n)) out.add(id);
  return out;
}

/** Copy the listed nodes and the edges between them. */
export function copyFragment(doc: CanvasDocument, ids: Iterable<string>): CanvasFragment {
  const set = new Set(ids);
  return {
    nodes: doc.nodes.filter((n) => set.has(n.id)).map((n) => structuredClone(n)),
    edges: doc.edges.filter((e) => set.has(e.fromNode) && set.has(e.toNode)).map((e) => structuredClone(e)),
  };
}

/** Give a fragment fresh ids and offset it, ready to add to a document. */
export function instantiateFragment(fragment: CanvasFragment, dx: number, dy: number, makeId: () => string = newId): CanvasFragment {
  const ids = new Map<string, string>();
  const nodes = fragment.nodes.map((n) => {
    const id = makeId();
    ids.set(n.id, id);
    return { ...structuredClone(n), id, x: Math.round(n.x + dx), y: Math.round(n.y + dy), ...sizeFix(n) } as CanvasNode;
  });
  const edges = fragment.edges
    .filter((e) => ids.has(e.fromNode) && ids.has(e.toNode))
    .map((e) => ({ ...structuredClone(e), id: makeId(), fromNode: ids.get(e.fromNode)!, toNode: ids.get(e.toNode)! }));
  return { nodes, edges };
}

/** Is a value a canvas fragment (from the clipboard)? Only the shape is checked; the server validates on save. */
export function isFragment(v: unknown): v is CanvasFragment {
  const f = v as CanvasFragment;
  return (
    !!f &&
    Array.isArray(f.nodes) &&
    Array.isArray(f.edges) &&
    f.nodes.every((n) => !!n && typeof n.id === 'string' && typeof n.type === 'string' && [n.x, n.y, n.width, n.height].every((k) => typeof k === 'number' && Number.isFinite(k))) &&
    f.edges.every((e) => !!e && typeof e.id === 'string' && typeof e.fromNode === 'string' && typeof e.toNode === 'string')
  );
}
