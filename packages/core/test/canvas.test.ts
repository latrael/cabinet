import { describe, expect, test } from 'vitest';
import {
  CanvasValidationError,
  MAX_CANVAS_BYTES,
  MAX_CANVAS_NODES,
  assertCanvasSlug,
  canvasDisplayBox,
  canvasMinSize,
  canvasName,
  canvasNameFromSlug,
  canvasFilePaths,
  canvasPreview,
  canvasNodeUndersized,
  canvasSlugFromPath,
  isCanvasPath,
  isKnownCanvasNode,
  isUnknownCanvasNode,
  parseCanvas,
  rewriteCanvasFilePaths,
  serializeCanvas,
  serializeCanvasChecked,
  validateCanvas,
  type CanvasDocument,
} from '../src/canvas.ts';
import { FOREIGN_CANVAS } from './helpers.ts';


const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', text: id, x: 0, y: 0, width: 100, height: 50, ...extra });

describe('parse and round-trip', () => {
  test('unknown properties on the document, nodes and edges survive a round trip', () => {
    const { doc, droppedEdges } = parseCanvas(FOREIGN_CANVAS);
    expect(droppedEdges).toEqual([]);
    const out = serializeCanvas(doc);
    // Same data, different formatting only.
    expect(JSON.parse(out)).toEqual(JSON.parse(FOREIGN_CANVAS));
    // Re-parsing and re-serialising is stable byte for byte.
    expect(serializeCanvas(parseCanvas(out).doc)).toBe(out);
  });

  test('serialised output is deterministic: two-space indent, stable key order, trailing newline', () => {
    const out = serializeCanvas(parseCanvas(FOREIGN_CANVAS).doc);
    expect(out.endsWith('}\n')).toBe(true);
    expect(out).toContain('\n  "nodes": [\n    {\n      "id": "n1",\n      "type": "file",\n      "file": "sources/japanese-listening-rooms.md"');
    const parsed = JSON.parse(out);
    expect(Object.keys(parsed)).toEqual(['nodes', 'edges', 'metadata', 'obsidianViewport']);
    expect(Object.keys(parsed.nodes[0])).toEqual(['id', 'type', 'file', 'subpath', 'x', 'y', 'width', 'height', 'knovumPinned']);
    expect(Object.keys(parsed.nodes[1])).toEqual(['id', 'type', 'text', 'x', 'y', 'width', 'height', 'color', 'cabinetStyle']);
    expect(Object.keys(parsed.edges[0])).toEqual(['id', 'fromNode', 'fromSide', 'toNode', 'toSide', 'toEnd', 'label', 'obsidianCurve']);
    // node order is kept (z-order / creation order)
    expect(parsed.nodes.map((n: { id: string }) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
  });

  test('empty text and missing arrays are an empty canvas', () => {
    expect(parseCanvas('').doc).toEqual({ nodes: [], edges: [] });
    expect(parseCanvas('{}').doc).toEqual({ nodes: [], edges: [] });
    expect(serializeCanvas({ nodes: [], edges: [] })).toBe('{\n  "nodes": [],\n  "edges": []\n}\n');
  });

  test('malformed JSON is rejected with a clear error', () => {
    expect(() => parseCanvas('{"nodes": [')).toThrow(CanvasValidationError);
    try {
      parseCanvas('{"nodes": [');
    } catch (e) {
      expect((e as CanvasValidationError).code).toBe('malformed_json');
      expect((e as Error).message).toMatch(/not valid JSON/);
    }
  });
});

describe('validate', () => {
  const codeOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof CanvasValidationError) return { code: e.code, issues: e.issues };
      throw e;
    }
    throw new Error('expected a CanvasValidationError');
  };

  test('requires an object with node and edge arrays', () => {
    expect(codeOf(() => validateCanvas([])).code).toBe('invalid');
    expect(codeOf(() => validateCanvas({ nodes: {} })).issues).toContain('"nodes" must be an array');
  });

  test('requires unique node and edge ids', () => {
    const r = codeOf(() => validateCanvas({ nodes: [node('a'), node('a')], edges: [] }));
    expect(r.issues).toContain('Duplicate node id "a"');
    const e = { id: 'e', fromNode: 'a', toNode: 'b' };
    expect(codeOf(() => validateCanvas({ nodes: [node('a'), node('b')], edges: [e, e] })).issues).toContain('Duplicate edge id "e"');
  });

  test('checks node fields per type', () => {
    const r = codeOf(() =>
      validateCanvas({
        nodes: [
          { id: 'a', type: 'text', x: 0, y: 0, width: 1, height: 1 },
          { id: 'b', type: 'file', x: 0, y: '1', width: 1, height: 1, file: 'notes/x.md' },
          { id: 'c', x: 0, y: 0, width: 1, height: 1 },
          node('d', { cabinetStyle: 'fancy' }),
        ],
      }),
    );
    expect(r.code).toBe('invalid');
    expect(r.issues).toEqual([
      'node "a" needs a string "text"',
      'node "b" needs a number "y"',
      'node "c" needs a non-empty string "type"',
      'node "d" has unknown cabinetStyle "fancy"',
    ]);
  });

  test('keeps nodes of unknown types exactly, checking only their geometry', () => {
    const embed = { payload: { deep: [1, { a: null }] }, id: 'u', type: 'future-thing', x: 1.5, y: -2, width: 10, height: 20, color: { r: 1 }, file: '../not-a-file-node.md' };
    const { doc } = validateCanvas({ nodes: [embed, node('t')], edges: [{ id: 'e', fromNode: 'u', toNode: 't' }] });
    expect(doc.nodes[0]).toEqual(embed);
    expect(isKnownCanvasNode(doc.nodes[0])).toBe(false);
    expect(isUnknownCanvasNode(doc.nodes[0])).toBe(true);
    expect(isKnownCanvasNode(doc.nodes[1])).toBe(true);
    // edges to unknown nodes are kept
    expect(doc.edges).toHaveLength(1);
    // an unknown node is never treated as a file node
    expect(canvasFilePaths(doc)).toEqual([]);
    expect(rewriteCanvasFilePaths(doc, '../not-a-file-node.md', 'x.md')).toBe(0);
    // byte-for-byte stable through parse and serialise
    const text = serializeCanvas(doc);
    expect(serializeCanvas(parseCanvas(text).doc)).toBe(text);
    expect(JSON.parse(text).nodes[0]).toEqual(embed);
    // geometry and id are still required
    const r = codeOf(() => validateCanvas({ nodes: [{ id: 'u', type: 'future-thing', x: 0, y: 0, width: 'wide' }] }));
    expect(r.issues).toEqual(['node "u" needs a number "width"', 'node "u" needs a number "height"']);
    expect(codeOf(() => validateCanvas({ nodes: [{ type: 'future-thing', x: 0, y: 0, width: 1, height: 1 }] })).issues).toEqual(['nodes[0] needs a non-empty string "id"']);
  });

  test('rejects file nodes that point outside the library', () => {
    for (const file of ['../secrets.md', '/etc/passwd', 'notes/../../x.md', 'C:/x.md', 'notes\\x.md']) {
      const r = codeOf(() => validateCanvas({ nodes: [{ id: 'a', type: 'file', file, x: 0, y: 0, width: 1, height: 1 }] }));
      expect(r.code).toBe('unsafe_path');
    }
  });

  test('drops edges whose nodes do not exist, and reports them', () => {
    const { doc, droppedEdges } = validateCanvas({
      nodes: [node('a'), node('b')],
      edges: [
        { id: 'ok', fromNode: 'a', toNode: 'b' },
        { id: 'gone', fromNode: 'a', toNode: 'zzz' },
      ],
    });
    expect(doc.edges.map((e) => e.id)).toEqual(['ok']);
    expect(droppedEdges).toEqual(['gone']);
  });

  test('checks edge sides and ends', () => {
    const r = codeOf(() => validateCanvas({ nodes: [node('a')], edges: [{ id: 'e', fromNode: 'a', toNode: 'a', fromSide: 'middle', toEnd: 'circle' }] }));
    expect(r.issues).toEqual(['edge "e" "fromSide" must be top, right, bottom or left', 'edge "e" "toEnd" must be none or arrow']);
  });

  test(`caps nodes at ${MAX_CANVAS_NODES} and files at 2 MB`, () => {
    const many = Array.from({ length: MAX_CANVAS_NODES + 1 }, (_, i) => node('n' + i));
    expect(codeOf(() => validateCanvas({ nodes: many })).code).toBe('too_many_nodes');
    expect(validateCanvas({ nodes: many.slice(0, MAX_CANVAS_NODES) }).doc.nodes).toHaveLength(MAX_CANVAS_NODES);

    const big: CanvasDocument = { nodes: [node('a', { text: 'x'.repeat(MAX_CANVAS_BYTES) }) as never], edges: [] };
    expect(codeOf(() => serializeCanvasChecked(big)).code).toBe('too_large');
    expect(codeOf(() => parseCanvas(serializeCanvas(big))).code).toBe('too_large');
  });

  test('validation returns a copy and never mutates its input', () => {
    const input = { nodes: [node('a')], edges: [{ id: 'e', fromNode: 'a', toNode: 'missing' }] };
    const snapshot = JSON.stringify(input);
    validateCanvas(input).doc.nodes[0].x = 99;
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('paths, names and helpers', () => {
  test('canvas paths', () => {
    expect(isCanvasPath('canvases/main.canvas')).toBe(true);
    expect(isCanvasPath('canvases/My board.canvas')).toBe(true);
    expect(isCanvasPath('canvases/.hidden.canvas')).toBe(false);
    expect(isCanvasPath('canvases/sub/x.canvas')).toBe(false);
    expect(isCanvasPath('notes/x.canvas')).toBe(false);
    expect(isCanvasPath('canvases/x.md')).toBe(false);
    expect(canvasSlugFromPath('canvases/listening-room.canvas')).toBe('listening-room');
  });

  test('slugs from URLs cannot escape the folder', () => {
    for (const bad of ['', '..', '../x', 'a/b', 'a\\b', '.hidden']) expect(() => assertCanvasSlug(bad)).toThrow(CanvasValidationError);
    expect(() => assertCanvasSlug('My board')).not.toThrow();
  });

  test('names', () => {
    expect(canvasNameFromSlug('listening-room')).toBe('Listening room');
    expect(canvasNameFromSlug('My board')).toBe('My board');
    expect(canvasName({ nodes: [], edges: [], cabinetName: 'DIY ideas' }, 'diy-ideas')).toBe('DIY ideas');
    expect(canvasName({ nodes: [], edges: [] }, 'main')).toBe('Main');
  });

  test('rewriting file paths only touches matching file nodes', () => {
    const { doc } = parseCanvas(FOREIGN_CANVAS);
    expect(rewriteCanvasFilePaths(doc, 'sources/japanese-listening-rooms.md', 'sources/listening-rooms.md')).toBe(1);
    expect(doc.nodes[0]).toMatchObject({ file: 'sources/listening-rooms.md', subpath: '#Content', knovumPinned: true });
    expect(rewriteCanvasFilePaths(doc, 'notes/nothing.md', 'notes/x.md')).toBe(0);
  });

  test('tile preview', () => {
    const { doc } = parseCanvas(FOREIGN_CANVAS);
    const p = canvasPreview(doc);
    expect(p.bounds).toEqual({ x: 0, y: 0, width: 962, height: 462 });
    expect(p.nodes).toHaveLength(5);
    expect(p.nodes[4]).toEqual({ id: 'n5', type: 'knovum-embed', x: 10, y: 20, width: 300, height: 200 });
    expect(p.nodes[1]).toEqual({ id: 'n2', type: 'text', x: 84, y: 62, width: 420, height: 60, color: '4' });
    expect(p.edges).toEqual([{ fromNode: 'n1', toNode: 'n2' }]);
    expect(canvasPreview({ nodes: [], edges: [] })).toEqual({ bounds: null, nodes: [], edges: [] });
  });
});

describe('undersized nodes (#54)', () => {
  const ODD = '{"nodes":[{"id":"a","type":"text","text":"x","x":0,"y":0,"width":-5,"height":1},{"id":"b","type":"file","file":"notes/a.md","x":400,"y":0,"width":0,"height":0},{"id":"c","type":"group","x":0,"y":300,"width":500,"height":-40},{"id":"d","type":"text","text":"ok","x":40,"y":40,"width":260,"height":140}],"edges":[{"id":"e","fromNode":"a","toNode":"b"}]}';

  test('zero and negative sizes are valid and kept exactly as stored', () => {
    const r = parseCanvas(ODD);
    expect(r.doc.nodes.map((n) => [n.width, n.height])).toEqual([[-5, 1], [0, 0], [500, -40], [260, 140]]);
    const out = serializeCanvas(r.doc);
    expect(out).toContain('"width": -5');
    expect(serializeCanvas(parseCanvas(out).doc)).toBe(out);
  });

  test('non-finite sizes are still rejected', () => {
    expect(() => validateCanvas({ nodes: [node('a', { width: Number.NaN })], edges: [] })).toThrow(CanvasValidationError);
    expect(() => validateCanvas({ nodes: [node('a', { height: Number.POSITIVE_INFINITY })], edges: [] })).toThrow(CanvasValidationError);
    expect(() => validateCanvas({ nodes: [node('a', { width: '5' })], edges: [] })).toThrow(CanvasValidationError);
  });

  test('the display box raises each size to the type minimum and leaves bigger ones alone', () => {
    const [a, b, c, d] = parseCanvas(ODD).doc.nodes;
    expect(canvasDisplayBox(a)).toEqual({ x: 0, y: 0, width: 120, height: 48 });
    expect(canvasDisplayBox(b)).toEqual({ x: 400, y: 0, width: 160, height: 72 });
    expect(canvasDisplayBox(c)).toEqual({ x: 0, y: 300, width: 500, height: 80 });
    expect(canvasDisplayBox(d)).toEqual({ x: 40, y: 40, width: 260, height: 140 });
    expect(canvasDisplayBox(node('p', { cabinetStyle: 'plain', width: 10, height: 10 }) as never)).toMatchObject({ width: 120, height: 32 });
    expect(canvasDisplayBox(node('u', { type: 'whiteboard', width: -1, height: -1 }) as never)).toMatchObject({ width: 120, height: 48 });
    expect(canvasDisplayBox({ ...d, width: Number.NaN })).toMatchObject({ width: 120 });
    expect([a, b, c, d].map(canvasNodeUndersized)).toEqual([true, true, true, false]);
    expect(canvasMinSize(b)).toEqual({ width: 160, height: 72 });
  });

  test('the tile preview draws undersized nodes at their display size', () => {
    const p = canvasPreview(parseCanvas(ODD).doc);
    for (const n of p.nodes) {
      expect(n.width).toBeGreaterThan(0);
      expect(n.height).toBeGreaterThan(0);
    }
    expect(p.nodes[0]).toEqual({ id: 'a', type: 'text', x: 0, y: 0, width: 120, height: 48 });
    expect(p.bounds).toEqual({ x: 0, y: 0, width: 560, height: 380 });
  });
});
