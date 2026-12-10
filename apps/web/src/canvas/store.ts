// The open canvas: the document, the selection and the undo stack, in one small external
// store. React subscribes with `useCanvas` (see ./useCanvas.ts). Pure apart from that.
//
// Every change to the document goes through `commit`, which records one undoable step and
// tells edit listeners (autosave) about it. Selection changes are not undoable.

import type { CanvasDocument, CanvasEdge, CanvasNode } from '@cabinet/core/canvas';
import * as ops from './doc-ops.ts';
import { History, HISTORY_LIMIT, type HistoryEntry } from './history.ts';

export interface CanvasSnapshot {
  doc: CanvasDocument;
  /** Selected node ids. */
  selection: ReadonlySet<string>;
  /** Selected edge ids (arrows). */
  edgeSelection: ReadonlySet<string>;
  canUndo: boolean;
  canRedo: boolean;
}

export type SelectMode = 'replace' | 'add' | 'toggle' | 'remove';

export type EditSource = 'commit' | 'undo' | 'redo';
export type EditListener = (doc: CanvasDocument, label: string, source: EditSource) => void;

const EMPTY: ReadonlySet<string> = new Set();

function applySelection(current: ReadonlySet<string>, ids: Iterable<string>, mode: SelectMode): ReadonlySet<string> {
  if (mode === 'replace') {
    const next = new Set(ids);
    return next.size ? next : EMPTY;
  }
  const next = new Set(current);
  for (const id of ids) {
    if (mode === 'add') next.add(id);
    else if (mode === 'remove') next.delete(id);
    else if (next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

export class CanvasStore {
  private snapshot: CanvasSnapshot;
  private readonly history: History<CanvasDocument>;
  private readonly listeners = new Set<() => void>();
  private readonly editListeners = new Set<EditListener>();

  constructor(doc: CanvasDocument, historyLimit = HISTORY_LIMIT) {
    this.history = new History(historyLimit);
    this.snapshot = { doc, selection: EMPTY, edgeSelection: EMPTY, canUndo: false, canRedo: false };
  }

  // ---------------------------------------------------------------- subscription

  getSnapshot = (): CanvasSnapshot => this.snapshot;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /** Called after every undoable change (commit, undo, redo), not after `load`. Autosave listens here. */
  onEdit(fn: EditListener): () => void {
    this.editListeners.add(fn);
    return () => {
      this.editListeners.delete(fn);
    };
  }

  get doc() {
    return this.snapshot.doc;
  }
  get selection() {
    return this.snapshot.selection;
  }
  get edgeSelection() {
    return this.snapshot.edgeSelection;
  }

  private set(patch: Partial<CanvasSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, canUndo: this.history.canUndo, canRedo: this.history.canRedo };
    for (const fn of this.listeners) fn();
  }

  /** Drop selected ids that no longer exist in the document. */
  private pruned(doc: CanvasDocument, selection = this.snapshot.selection, edgeSelection = this.snapshot.edgeSelection) {
    const nodeIds = new Set(doc.nodes.map((n) => n.id));
    const edgeIds = new Set(doc.edges.map((e) => e.id));
    const sel = [...selection].filter((id) => nodeIds.has(id));
    const edges = [...edgeSelection].filter((id) => edgeIds.has(id));
    return {
      selection: sel.length === selection.size ? selection : sel.length ? new Set(sel) : EMPTY,
      edgeSelection: edges.length === edgeSelection.size ? edgeSelection : edges.length ? new Set(edges) : EMPTY,
    };
  }

  // ---------------------------------------------------------------- edits

  /**
   * Apply `recipe` to the document as one undoable step named `label`. Returns false (and
   * records nothing) when the recipe returns the same document. `select` replaces the node
   * selection afterwards (e.g. the nodes just added).
   */
  commit(label: string, recipe: (doc: CanvasDocument) => CanvasDocument, opts: { select?: Iterable<string>; selectEdges?: Iterable<string> } = {}): boolean {
    const before = this.snapshot.doc;
    const after = recipe(before);
    if (after === before) {
      if (opts.select || opts.selectEdges) this.select(opts.select ?? [], 'replace', opts.selectEdges);
      return false;
    }
    this.history.push(before, after, label);
    const selection = opts.select ? applySelection(EMPTY, opts.select, 'replace') : this.snapshot.selection;
    const edgeSelection = opts.selectEdges ? applySelection(EMPTY, opts.selectEdges, 'replace') : opts.select ? EMPTY : this.snapshot.edgeSelection;
    this.set({ doc: after, ...this.pruned(after, selection, edgeSelection) });
    for (const fn of this.editListeners) fn(after, label, 'commit');
    return true;
  }

  /**
   * Fold a follow-up change into the most recent step instead of recording a new one, when that
   * step is still the latest and the document has not changed since (e.g. an image card placed a
   * moment ago takes the height of its picture once it loads). Returns false and changes nothing
   * otherwise, so the caller never rewrites an older step.
   */
  amend(label: string, recipe: (doc: CanvasDocument) => CanvasDocument): boolean {
    const last = this.history.last;
    const before = this.snapshot.doc;
    if (!last || last.label !== label || last.after !== before) return false;
    const after = recipe(before);
    if (after === before) return false;
    this.history.amendLast(after);
    this.set({ doc: after, ...this.pruned(after) });
    for (const fn of this.editListeners) fn(after, label, 'commit');
    return true;
  }

  /** Add nodes (and edges between them) and select the new nodes. */
  addNodes(label: string, nodes: CanvasNode[], edges: CanvasEdge[] = []) {
    return this.commit(label, (d) => ops.addNodes(d, nodes, edges), { select: nodes.map((n) => n.id) });
  }
  updateNodes(label: string, patches: ReadonlyMap<string, ops.NodePatch> | Record<string, ops.NodePatch>) {
    return this.commit(label, (d) => ops.updateNodes(d, patches));
  }
  moveNodes(label: string, ids: Iterable<string>, dx: number, dy: number) {
    return this.commit(label, (d) => ops.moveNodes(d, ids, dx, dy));
  }
  /** Remove nodes and the arrows touching them. Library items are not affected. */
  removeNodes(label: string, ids: Iterable<string>) {
    return this.commit(label, (d) => ops.removeNodes(d, ids));
  }
  addEdges(label: string, edges: CanvasEdge[]) {
    return this.commit(label, (d) => ops.addEdges(d, edges), { select: [], selectEdges: edges.map((e) => e.id) });
  }
  updateEdges(label: string, patches: ReadonlyMap<string, ops.EdgePatch> | Record<string, ops.EdgePatch>) {
    return this.commit(label, (d) => ops.updateEdges(d, patches));
  }
  removeEdges(label: string, ids: Iterable<string>) {
    return this.commit(label, (d) => ops.removeEdges(d, ids));
  }
  /** Remove the selected nodes (with their arrows) and the selected arrows, as one step. */
  removeSelection(label = 'Remove') {
    const nodes = this.snapshot.selection;
    const edges = this.snapshot.edgeSelection;
    return this.commit(label, (d) => ops.removeEdges(ops.removeNodes(d, nodes), edges));
  }

  undo(): HistoryEntry<CanvasDocument> | null {
    const entry = this.history.undo();
    if (!entry) return null;
    this.set({ doc: entry.before, ...this.pruned(entry.before) });
    for (const fn of this.editListeners) fn(entry.before, entry.label, 'undo');
    return entry;
  }

  redo(): HistoryEntry<CanvasDocument> | null {
    const entry = this.history.redo();
    if (!entry) return null;
    this.set({ doc: entry.after, ...this.pruned(entry.after) });
    for (const fn of this.editListeners) fn(entry.after, entry.label, 'redo');
    return entry;
  }

  /**
   * Replace the document without recording a step or notifying autosave: a fresh load, or
   * "use theirs" after a conflict. The undo stack is cleared by default, since its snapshots
   * belong to the old version.
   */
  load(doc: CanvasDocument, opts: { keepHistory?: boolean } = {}) {
    if (!opts.keepHistory) this.history.clear();
    this.set({ doc, ...this.pruned(doc) });
  }

  // ---------------------------------------------------------------- selection

  select(ids: Iterable<string>, mode: SelectMode = 'replace', edgeIds?: Iterable<string>) {
    const selection = applySelection(this.snapshot.selection, ids, mode);
    const edgeSelection = edgeIds ? applySelection(this.snapshot.edgeSelection, edgeIds, mode) : mode === 'replace' ? EMPTY : this.snapshot.edgeSelection;
    if (sameSet(selection, this.snapshot.selection) && sameSet(edgeSelection, this.snapshot.edgeSelection)) return;
    this.set({ selection, edgeSelection });
  }

  selectEdges(ids: Iterable<string>, mode: SelectMode = 'replace') {
    const edgeSelection = applySelection(this.snapshot.edgeSelection, ids, mode);
    const selection = mode === 'replace' ? EMPTY : this.snapshot.selection;
    if (sameSet(selection, this.snapshot.selection) && sameSet(edgeSelection, this.snapshot.edgeSelection)) return;
    this.set({ selection, edgeSelection });
  }

  selectAll() {
    this.select(
      this.snapshot.doc.nodes.map((n) => n.id),
      'replace',
    );
  }

  clearSelection() {
    this.select([], 'replace', []);
  }

  /** The selected nodes, in document order. */
  selectedNodes(): CanvasNode[] {
    const sel = this.snapshot.selection;
    return sel.size ? this.snapshot.doc.nodes.filter((n) => sel.has(n.id)) : [];
  }
}
