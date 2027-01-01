// Canvas fixtures for e2e tests: a small canvas built from sample-library
// items, and a generated large canvas for the performance check.

import { expect, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasEdge, CanvasNode } from '../../packages/core/src/canvas.ts';

/** The page of an item is open: its address, and its name on the current tab. */
export async function expectOpened(page: Page, title: string) {
  await expect(page).toHaveURL(/\/(item|notes)\//);
  await expect(page.getByTestId('tabs').getByRole('tab', { selected: true })).toHaveText(title);
}

/** The library drawer is where it ends up: its right edge on the canvas's. */
export async function drawerSettled(page: Page) {
  await expect
    .poll(async () => {
      const [area, drawer] = await Promise.all([page.getByTestId('canvas').boundingBox(), page.getByTestId('canvas-library-drawer').boundingBox()]);
      return Math.round(area!.x + area!.width - drawer!.x - drawer!.width) + Math.round(drawer!.width - 330);
    })
    .toBe(0);
}

/** Free text, a "Lighting" group with two cards, three more cards, four labelled arrows. */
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
