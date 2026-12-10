import { describe, expect, test } from 'vitest';
import type { CanvasDocument, CanvasNode } from '@cabinet/core/canvas';
import { History } from '../src/canvas/history.ts';
import { CanvasStore } from '../src/canvas/store.ts';
import { addNodes, copyFragment, instantiateFragment, isFragment, moveNodes, nodesInside, removeNodes, withGroupContents } from '../src/canvas/doc-ops.ts';

const text = (id: string, x = 0, y = 0): CanvasNode => ({ id, type: 'text', text: id, x, y, width: 100, height: 60 });
const doc = (): CanvasDocument => ({
  nodes: [text('a'), text('b', 200), text('c', 400)],
  edges: [
    { id: 'e1', fromNode: 'a', toNode: 'b' },
    { id: 'e2', fromNode: 'b', toNode: 'c', label: 'Supports' },
  ],
  cabinetName: 'Main',
  extra: { kept: true },
});

describe('undo stack', () => {
  test('undo and redo walk the snapshots; a new step clears redo', () => {
    const h = new History<number>();
    h.push(0, 1, 'one');
    h.push(1, 2, 'two');
    expect(h.undo()?.before).toBe(1);
    expect(h.undo()?.before).toBe(0);
    expect(h.undo()).toBeNull();
    expect(h.redo()?.after).toBe(1);
    h.push(1, 5, 'five');
    expect(h.canRedo).toBe(false);
    expect(h.undo()?.label).toBe('five');
  });

  test('keeps at most the limit (100 by default)', () => {
    const h = new History<number>();
    for (let i = 0; i < 150; i++) h.push(i, i + 1, String(i));
    expect(h.size).toBe(100);
    let last = null;
    while (h.canUndo) last = h.undo();
    expect(last?.before).toBe(50);
  });
});

describe('canvas store', () => {
  test('commit records one step per change and notifies edit listeners', () => {
    const s = new CanvasStore(doc());
    const edits: string[] = [];
    s.onEdit((_d, label, source) => edits.push(`${source}:${label}`));
    expect(s.moveNodes('Move', ['a', 'b'], 16, 0)).toBe(true);
    expect(s.doc.nodes.map((n) => n.x)).toEqual([16, 216, 400]);
    expect(s.moveNodes('Move', ['a'], 0, 0)).toBe(false); // no change, no step
    s.undo();
    expect(s.doc.nodes.map((n) => n.x)).toEqual([0, 200, 400]);
    s.redo();
    expect(s.doc.nodes.map((n) => n.x)).toEqual([16, 216, 400]);
    expect(edits).toEqual(['commit:Move', 'undo:Move', 'redo:Move']);
    expect(s.doc.extra).toEqual({ kept: true });
    expect(s.doc.cabinetName).toBe('Main');
  });

  test('add, resize, remove and duplicate are undoable', () => {
    const s = new CanvasStore(doc());
    s.addNodes('Add text card', [text('d', 0, 300)]);
    expect([...s.selection]).toEqual(['d']);
    s.updateNodes('Resize', { d: { width: 240, height: 120 } });
    s.select(['b']);
    s.removeSelection();
    expect(s.doc.nodes.map((n) => n.id)).toEqual(['a', 'c', 'd']);
    expect(s.doc.edges).toEqual([]); // both arrows touched b
    expect(s.selection.size).toBe(0);
    s.undo();
    expect(s.doc.edges.map((e) => e.id)).toEqual(['e1', 'e2']);
    s.undo();
    expect(s.doc.nodes.find((n) => n.id === 'd')?.width).toBe(100);
    s.undo();
    expect(s.doc.nodes.find((n) => n.id === 'd')).toBeUndefined();
    expect(s.selection.size).toBe(0); // pruned
    expect(s.getSnapshot().canUndo).toBe(false);
    expect(s.getSnapshot().canRedo).toBe(true);
  });

  test('arrows are covered too', () => {
    const s = new CanvasStore(doc());
    s.addEdges('Connect', [{ id: 'e3', fromNode: 'a', toNode: 'c' }]);
    expect([...s.edgeSelection]).toEqual(['e3']);
    s.updateEdges('Label', { e3: { label: 'Informs' } });
    s.removeEdges('Remove arrow', ['e1']);
    expect(s.doc.edges.map((e) => [e.id, e.label])).toEqual([
      ['e2', 'Supports'],
      ['e3', 'Informs'],
    ]);
    s.undo();
    s.undo();
    s.undo();
    expect(s.doc.edges.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  test('selection modes and select all', () => {
    const s = new CanvasStore(doc());
    s.select(['a']);
    s.select(['b'], 'add');
    s.select(['a'], 'toggle');
    expect([...s.selection]).toEqual(['b']);
    s.selectAll();
    expect(s.selection.size).toBe(3);
    s.clearSelection();
    expect(s.selection.size).toBe(0);
  });

  test('load replaces the document without an undo step or an edit event', () => {
    const s = new CanvasStore(doc());
    let edits = 0;
    s.onEdit(() => edits++);
    s.moveNodes('Move', ['a'], 8, 8);
    s.load({ nodes: [], edges: [] });
    expect(edits).toBe(1);
    expect(s.getSnapshot().canUndo).toBe(false);
  });

  test('the history is bounded at 100 steps per visit', () => {
    const s = new CanvasStore(doc());
    for (let i = 0; i < 120; i++) s.moveNodes('Move', ['a'], 1, 0);
    let n = 0;
    while (s.undo()) n++;
    expect(n).toBe(100);
    expect(s.doc.nodes[0].x).toBe(20);
  });
});

describe('document operations', () => {
  test('duplicating a fragment gives fresh ids and keeps the inner arrows only', () => {
    const d = doc();
    const frag = copyFragment(d, ['a', 'b']);
    expect(frag.edges.map((e) => e.id)).toEqual(['e1']);
    let n = 0;
    const copy = instantiateFragment(frag, 24, 24, () => `n${n++}`);
    expect(copy.nodes.map((x) => [x.id, x.x, x.y])).toEqual([
      ['n0', 24, 24],
      ['n1', 224, 24],
    ]);
    expect(copy.edges).toEqual([{ id: 'n2', fromNode: 'n0', toNode: 'n1' }]);
    expect(d.nodes[0].x).toBe(0); // source untouched
    expect(isFragment(JSON.parse(JSON.stringify(copy)))).toBe(true);
    expect(isFragment({ nodes: [{ id: 1 }], edges: [] })).toBe(false);
  });

  test('groups are added behind and carry the cards inside them', () => {
    const d = addNodes(doc(), [{ id: 'g', type: 'group', label: 'Lighting', x: -20, y: -20, width: 360, height: 120 }]);
    expect(d.nodes[0].id).toBe('g');
    expect(nodesInside(d, d.nodes[0])).toEqual(['a', 'b']);
    expect([...withGroupContents(d, ['g'])].sort()).toEqual(['a', 'b', 'g']);
  });

  test('operations never mutate their input', () => {
    const d = doc();
    const frozen = JSON.stringify(d);
    moveNodes(d, ['a'], 5, 5);
    removeNodes(d, ['a']);
    expect(JSON.stringify(d)).toBe(frozen);
    expect(removeNodes(d, ['zzz'])).toBe(d);
  });
});
