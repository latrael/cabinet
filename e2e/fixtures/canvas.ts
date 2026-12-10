// Canvas fixtures for e2e tests: a small canvas like mockup 01 built from sample-library
// items, and a generated large canvas for the performance check.

import type { CanvasDocument, CanvasEdge, CanvasNode } from '../../packages/core/src/canvas.ts';

/** Mockup 01: free text, a "Lighting" group with two cards, three more cards, four labelled arrows. */
export function mainCanvasDoc(): CanvasDocument {
  return {
    nodes: [
      { id: 'g-lighting', type: 'group', label: 'Lighting', x: 40, y: 180, width: 560, height: 320 },
      { id: 't-question', type: 'text', text: 'Quiet, or just calm?', cabinetStyle: 'plain', x: 64, y: 40, width: 360, height: 48 },
      { id: 'n-lamp', type: 'file', file: 'sources/paper-lamp-photo.md', x: 72, y: 232, width: 240, height: 240 },
      { id: 'n-bulb', type: 'file', file: 'sources/bulb-colour-temperature.md', x: 336, y: 232, width: 232, height: 136 },
      { id: 'n-rooms', type: 'file', file: 'sources/japanese-listening-rooms.md', x: 712, y: 104, width: 264, height: 144 },
      { id: 'n-primer', type: 'file', file: 'sources/room-acoustics-primer.md', x: 752, y: 560, width: 256, height: 128 },
      { id: 'n-calm', type: 'file', file: 'notes/what-makes-a-room-calm.md', x: 248, y: 664, width: 272, height: 112 },
    ],
    edges: [
      { id: 'e-supports', fromNode: 'n-rooms', fromSide: 'left', toNode: 'n-bulb', toSide: 'right', label: 'Supports' },
      { id: 'e-related', fromNode: 'n-bulb', toNode: 'n-primer', label: 'Related to' },
      { id: 'e-informs', fromNode: 'n-calm', fromSide: 'top', toNode: 'g-lighting', toSide: 'bottom', label: 'Informs' },
      { id: 'e-derives', fromNode: 'n-primer', fromSide: 'left', toNode: 'n-calm', toSide: 'right', label: 'Derives from' },
    ],
  };
}

/**
 * A generated canvas: `count` text cards on a grid and `edgeCount` arrows between neighbours.
 * Deterministic, so runs are comparable.
 */
export function largeCanvas(count = 1000, edgeCount = 1600): CanvasDocument {
  const cols = Math.ceil(Math.sqrt(count));
  const nodes: CanvasNode[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    nodes.push({ id: `n${i}`, type: 'text', text: `Card ${i}\nA generated card for the performance check.`, x: col * 320, y: row * 200, width: 260, height: 140 });
  }
  const edges: CanvasEdge[] = [];
  for (let i = 0; edges.length < edgeCount && i < count; i++) {
    if ((i + 1) % cols !== 0 && i + 1 < count) edges.push({ id: `e${edges.length}`, fromNode: `n${i}`, toNode: `n${i + 1}` });
    if (edges.length < edgeCount && i + cols < count) edges.push({ id: `e${edges.length}`, fromNode: `n${i}`, toNode: `n${i + cols}`, label: i % 7 === 0 ? 'Leads to' : undefined });
  }
  return { nodes, edges };
}
