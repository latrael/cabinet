// Issue #54: a canvas file from another tool with zero or negative card sizes opens without
// errors, draws those cards at their minimum size, and stays byte-exact on disk until the person
// moves or resizes one of them.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasNode } from '../packages/core/src/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

// Written by "another tool": compact JSON, not Cabinet's formatting, so any rewrite would show.
const ODD = JSON.stringify({
  nodes: [
    { id: 'neg', type: 'text', text: 'Negative width', x: 0, y: 0, width: -5, height: 1 },
    { id: 'zero', type: 'file', file: 'notes/what-makes-a-room-calm.md', x: 320, y: 0, width: 0, height: 0 },
    { id: 'grp', type: 'group', label: 'Flat', x: 0, y: 240, width: 400, height: -40 },
    { id: 'ok', type: 'text', text: 'A normal card', x: 600, y: 0, width: 260, height: 140 },
  ],
  edges: [{ id: 'e1', fromNode: 'neg', toNode: 'zero' }],
});

const canvasFile = () => join(lib.dir, 'canvases', 'odd-sizes.canvas');
const raw = () => readFileSync(canvasFile(), 'utf8');
const nodeIn = (id: string): CanvasNode | undefined => (JSON.parse(raw()) as CanvasDocument).nodes.find((n) => n.id === id);
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

/** Console errors and uncaught exceptions on the page. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test.beforeAll(async () => {
  lib = tempLibrary();
  writeFileSync(canvasFile(), ODD);
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

test('the list tile and the Home tile draw a canvas with zero and negative sizes without errors', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(`${srv.url}/canvases`);
  const tile = page.getByTestId('canvas-list').locator('.cv-tile-link', { hasText: 'Odd sizes' });
  await expect(tile).toBeVisible();
  const rects = tile.locator('.cv-tile-preview rect.cv-tile-card, .cv-tile-preview rect.cv-tile-group');
  await expect(rects).toHaveCount(4);
  const sizes = await rects.evaluateAll((els) => els.map((el) => [Number(el.getAttribute('width')), Number(el.getAttribute('height'))]));
  for (const [w, h] of sizes) {
    expect(w).toBeGreaterThan(0);
    expect(h).toBeGreaterThan(0);
  }
  await expect(tile.locator('.cv-tile-preview path.cv-tile-edge')).toHaveCount(1);

  await page.goto(srv.url + '/');
  await expect(page.locator('.cv-tile-preview').first()).toBeVisible();
  expect(errors).toEqual([]);
  expect(raw()).toBe(ODD);
});

test('the cards draw at their minimum size, can be selected and resized, and only the changed card is rewritten', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(`${srv.url}/canvases/odd-sizes`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+0'); // 100%: screen pixels are world pixels
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');

  const neg = (await card(page, 'neg').boundingBox())!;
  expect([Math.round(neg.width), Math.round(neg.height)]).toEqual([120, 48]);
  const zero = (await card(page, 'zero').boundingBox())!;
  expect([Math.round(zero.width), Math.round(zero.height)]).toEqual([160, 72]);
  const grp = (await card(page, 'grp').boundingBox())!;
  expect([Math.round(grp.width), Math.round(grp.height)]).toEqual([400, 80]);
  // The arrow between the two undersized cards is drawn.
  await expect(page.locator('[data-edge-id="e1"] .cv-edge-line')).toBeAttached();

  // Opening and selecting changes nothing on disk.
  await card(page, 'neg').click();
  await expect(card(page, 'neg')).toHaveAttribute('aria-pressed', 'true');
  const handle = page.locator('[data-handle="se"]');
  await expect(handle).toBeVisible();
  await page.waitForTimeout(400);
  expect(raw()).toBe(ODD);

  // Resizing starts from the drawn size and writes a real one.
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 20, h.y + h.height / 2 + 20, { steps: 4 });
  await page.mouse.move(h.x + h.width / 2 + 40, h.y + h.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => [nodeIn('neg')?.width, nodeIn('neg')?.height]).toEqual([160, 88]);
  // The other undersized cards keep exactly what the other tool wrote.
  expect([nodeIn('zero')?.width, nodeIn('zero')?.height]).toEqual([0, 0]);
  expect([nodeIn('grp')?.width, nodeIn('grp')?.height]).toEqual([400, -40]);

  // Moving an undersized card writes its drawn size too.
  await card(page, 'zero').click();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => nodeIn('zero')).toMatchObject({ y: 16, width: 160, height: 72 });
  expect([nodeIn('grp')?.width, nodeIn('grp')?.height]).toEqual([400, -40]);

  expect(errors).toEqual([]);
});
