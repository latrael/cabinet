// Tidy up: the toolbar button lays the cards out along their arrows as one undoable step, and the
// new layout is autosaved.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { CanvasDocument } from '../packages/core/src/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const text = (id: string, x: number, y: number) => ({ id, type: 'text', text: `Card ${id}`, x, y, width: 260, height: 140 });
const MESSY: CanvasDocument = {
  nodes: [text('c', -600, 400), text('a', 700, -300), text('b', 0, 900), text('loose', 300, 300)],
  edges: [
    { id: 'ab', fromNode: 'a', toNode: 'b', label: 'leads to' },
    { id: 'bc', fromNode: 'b', toNode: 'c', label: 'then' },
  ],
};

const canvasFile = () => join(lib.dir, 'canvases', 'messy.canvas');
const saved = () => JSON.parse(readFileSync(canvasFile(), 'utf8')) as CanvasDocument;
const pos = (doc: CanvasDocument, id: string) => {
  const n = doc.nodes.find((x) => x.id === id)!;
  return { x: n.x, y: n.y };
};

test.beforeAll(async () => {
  lib = tempLibrary();
  writeFileSync(canvasFile(), JSON.stringify(MESSY));
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

test('Tidy up lays the flow out left to right, saves it, and Undo puts it back', async ({ page }) => {
  await page.goto(`${srv.url}/canvases/messy`);
  await expect(page.locator('[data-node-id="a"]')).toBeVisible();

  await page.getByTestId('canvas-tidy').click();
  await expect(page.getByText('Tidied 4 cards, 1 flow', { exact: true })).toBeVisible();
  await expect.poll(() => pos(saved(), 'a').x < pos(saved(), 'b').x && pos(saved(), 'b').x < pos(saved(), 'c').x, { timeout: 8000 }).toBe(true);
  const doc = saved();
  expect(pos(doc, 'a').y).toBe(pos(doc, 'b').y);
  expect(doc.edges.find((e) => e.id === 'ab')).toMatchObject({ fromSide: 'right', toSide: 'left' });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => pos(saved(), 'a'), { timeout: 8000 }).toEqual({ x: 700, y: -300 });

  // Tidying twice in a row changes nothing the second time.
  await expect(page.getByText('Tidied 4 cards, 1 flow', { exact: true })).toHaveCount(0, { timeout: 8000 });
  await page.getByTestId('canvas-tidy').click();
  await expect(page.getByText('Tidied 4 cards, 1 flow', { exact: true })).toBeVisible();
  await page.locator('[data-canvas-viewport]').focus();
  await page.keyboard.press('Shift+T');
  await expect(page.getByText('Already tidy')).toBeVisible();
});
