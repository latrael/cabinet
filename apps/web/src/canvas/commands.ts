// Canvas commands: each is one undoable step on the store. Shared by the keyboard, the
// toolbar, the selection bar and the clipboard.

import type { CanvasFileNode, CanvasGroupNode, CanvasNode, CanvasTextNode } from '@cabinet/core/canvas';
import type { Item } from '@cabinet/core/types';
import { copyFragment, instantiateFragment, newId, nodeBox, withGroupContents, type CanvasFragment, type NodePatch } from './doc-ops.ts';
import { DUPLICATE_OFFSET, GROUP_PADDING, minSize, NEW_SIZE, sizeFix, snap, unionBoxes, type Point, type Size } from './geometry.ts';
import type { CanvasStore } from './store.ts';

export type CreateKind = 'text' | 'plain' | 'group';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const cards = (n: number) => plural(n, 'card');

/** Add a text card, free text or group centred on `at` and select it. Returns its id. */
export function createNode(store: CanvasStore, kind: CreateKind, at: Point): string {
  const size = NEW_SIZE[kind];
  const base = { id: newId(), x: snap(at[0] - size.width / 2), y: snap(at[1] - size.height / 2), width: size.width, height: size.height };
  let node: CanvasNode;
  if (kind === 'group') node = { ...base, type: 'group', label: 'Group' } satisfies CanvasGroupNode;
  else if (kind === 'plain') node = { ...base, type: 'text', text: '', cabinetStyle: 'plain' } satisfies CanvasTextNode;
  else node = { ...base, type: 'text', text: '' } satisfies CanvasTextNode;
  store.addNodes(kind === 'group' ? 'Add group' : kind === 'plain' ? 'Add free text' : 'Add text card', [node]);
  return node.id;
}

/** Wrap the selected cards in a new group frame. Returns its id, or null with nothing selected. */
export function groupSelection(store: CanvasStore): string | null {
  const nodes = store.selectedNodes();
  const box = unionBoxes(nodes.map(nodeBox));
  if (!box) return null;
  const pad = GROUP_PADDING;
  const x = snap(box.x - pad);
  const y = snap(box.y - pad);
  const group: CanvasGroupNode = { id: newId(), type: 'group', label: 'Group', x, y, width: snap(box.x + box.width + pad) - x, height: snap(box.y + box.height + pad) - y };
  store.addNodes('Group cards', [group]);
  return group.id;
}

/** Place a library item as a file card centred on `at`. */
export function placeItem(store: CanvasStore, item: Pick<Item, 'path' | 'type'>, at: Point, size: Size = item.type === 'image' ? NEW_SIZE.image : item.type === 'link' ? NEW_SIZE.link : NEW_SIZE.file): string {
  const node: CanvasFileNode = { id: newId(), type: 'file', file: item.path, x: snap(at[0] - size.width / 2), y: snap(at[1] - size.height / 2), width: size.width, height: size.height };
  store.addNodes('Add card', [node]);
  return node.id;
}

/**
 * Colour the selected cards, groups and arrows with a preset id (`"1"`–`"6"`), a hex colour, or
 * none (`undefined` removes the property). One undoable step. Returns how many were changed.
 */
export function colorSelection(store: CanvasStore, color: string | undefined): number {
  const nodes = store.selectedNodes().filter((n) => n.color !== color);
  const edges = store.doc.edges.filter((e) => store.edgeSelection.has(e.id) && e.color !== color);
  if (!nodes.length && !edges.length) return 0;
  const strip = <T extends Record<string, unknown>>(o: T): T => {
    const next: Record<string, unknown> = { ...o };
    if (color) next.color = color;
    else delete next.color;
    return next as T;
  };
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edgeIds = new Set(edges.map((e) => e.id));
  store.commit(color ? 'Colour' : 'Remove colour', (doc) => ({
    ...doc,
    nodes: nodeIds.size ? doc.nodes.map((n) => (nodeIds.has(n.id) ? strip(n) : n)) : doc.nodes,
    edges: edgeIds.size ? doc.edges.map((e) => (edgeIds.has(e.id) ? strip(e) : e)) : doc.edges,
  }));
  return nodes.length + edges.length;
}

/**
 * Save the text of a text card or free text after editing it in place, growing the card to fit
 * (never shrinking one the person made taller). One undoable step; false when nothing changed.
 */
export function editText(store: CanvasStore, id: string, text: string, fitHeight?: number): boolean {
  const node = store.doc.nodes.find((n) => n.id === id);
  if (!node || node.type !== 'text') return false;
  const patch: NodePatch = {};
  if (node.text !== text) patch.text = text;
  if (fitHeight && fitHeight > nodeBox(node).height) Object.assign(patch, sizeFix(node), { height: Math.ceil(fitHeight / 8) * 8 });
  if (!Object.keys(patch).length) return false;
  return store.updateNodes(node.cabinetStyle === 'plain' ? 'Edit free text' : 'Edit text card', { [id]: patch });
}

/** Rename a group in place. An empty name removes the label. */
export function renameGroup(store: CanvasStore, id: string, label: string): boolean {
  const node = store.doc.nodes.find((n) => n.id === id);
  if (!node || node.type !== 'group') return false;
  const next = label.trim();
  if ((node.label ?? '') === next) return false;
  return store.commit('Rename group', (doc) => ({
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (n.id !== id) return n;
      const out: Record<string, unknown> = { ...n };
      if (next) out.label = next;
      else delete out.label;
      return out as CanvasNode;
    }),
  }));
}

/** ⌘D: copies of the selection (and the arrows between them), offset by 24px, selected. */
export function duplicateSelection(store: CanvasStore): number {
  const ids = withGroupContents(store.doc, store.selection);
  if (!ids.size) return 0;
  const copy = instantiateFragment(copyFragment(store.doc, ids), DUPLICATE_OFFSET, DUPLICATE_OFFSET);
  store.addNodes(`Duplicate ${cards(copy.nodes.length)}`, copy.nodes, copy.edges);
  return copy.nodes.length;
}

/** The selection as a clipboard fragment (group contents included). */
export function copySelection(store: CanvasStore): CanvasFragment | null {
  const ids = withGroupContents(store.doc, store.selection);
  return ids.size ? copyFragment(store.doc, ids) : null;
}

/** Paste a fragment centred on `at`, or offset from where it was copied. Selects the pasted cards. */
export function pasteFragment(store: CanvasStore, fragment: CanvasFragment, at?: Point, repeat = 1): number {
  const box = unionBoxes(fragment.nodes.map(nodeBox));
  if (!box) return 0;
  const [dx, dy] = at ? [snap(at[0] - (box.x + box.width / 2)), snap(at[1] - (box.y + box.height / 2))] : [DUPLICATE_OFFSET * repeat, DUPLICATE_OFFSET * repeat];
  const copy = instantiateFragment(fragment, dx, dy);
  store.addNodes(`Paste ${cards(copy.nodes.length)}`, copy.nodes, copy.edges);
  return copy.nodes.length;
}

/** Arrow keys: move the selection (and the cards inside selected groups). */
export function nudgeSelection(store: CanvasStore, dx: number, dy: number): number {
  const ids = withGroupContents(store.doc, store.selection);
  if (!ids.size) return 0;
  store.moveNodes(`Move ${cards(store.selection.size)}`, ids, dx, dy);
  return store.selection.size;
}

/** Alt + arrow keys: grow or shrink each selected card, never below its minimum size. */
export function resizeSelection(store: CanvasStore, dw: number, dh: number): number {
  const nodes = store.selectedNodes();
  const patches = new Map<string, NodePatch>();
  for (const n of nodes) {
    const min = minSize(n);
    const box = nodeBox(n);
    patches.set(n.id, { width: Math.max(min.width, box.width + dw), height: Math.max(min.height, box.height + dh) });
  }
  store.updateNodes(`Resize ${cards(nodes.length)}`, patches);
  return nodes.length;
}

/** Delete / Backspace / Remove: take the selection (and its arrows) off the canvas. */
export function removeSelection(store: CanvasStore): number {
  const n = store.selection.size + store.edgeSelection.size;
  if (!n) return 0;
  store.removeSelection(store.selection.size ? `Remove ${cards(store.selection.size)}` : 'Remove arrow');
  return n;
}
