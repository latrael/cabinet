// Issue #47: "On canvases" on an item's page. (Home's recent canvases, #46, went with Home.)

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = tempLibrary();
  // Start like a new library: the first list seeds an empty "Main".
  rmSync(join(lib.dir, 'canvases'), { recursive: true, force: true });
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => blockInternet(page));

async function api<T = any>(path: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(srv.url + path, {
    method: init.method ?? 'GET',
    headers: init.json === undefined ? {} : { 'content-type': 'application/json' },
    body: init.json === undefined ? undefined : JSON.stringify(init.json),
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

const card = (id: string, file: string, x = 0, y = 0) => ({ id, type: 'file', file, x, y, width: 262, height: 140 });
const note = (id: string, text: string, x = 0, y = 0) => ({ id, type: 'text', text, x, y, width: 250, height: 80 });

async function saveDoc(slug: string, nodes: unknown[], edges: unknown[] = []) {
  const current = await api(`/api/canvases/${slug}`);
  return api(`/api/canvases/${slug}`, { method: 'PUT', json: { doc: { nodes, edges }, baseHash: current.hash } });
}

/** Pin the camera for a canvas before the page loads (cameras live in localStorage, never in the file). */
async function presetCamera(page: Page, slug: string, camera: { x: number; y: number; scale: number }) {
  await page.addInitScript(
    ({ slug, camera }) => {
      if (sessionStorage.getItem('e2e.camera.' + slug)) return; // once per test, not on every navigation
      sessionStorage.setItem('e2e.camera.' + slug, '1');
      localStorage.setItem(`cabinet.canvas.camera.${slug}`, JSON.stringify(camera));
    },
    { slug, camera },
  );
}

async function cameraOf(page: Page) {
  return page.getByTestId('canvas-plane').evaluate((el) => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(el.style.transform)!;
    return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
  });
}

test('canvases made over the API show in the list with their preview', async ({ page }) => {
  const rooms = (await api('/api/items/japanese-listening-rooms')).item;
  const lamps = (await api('/api/items/what-makes-a-room-calm')).item;
  for (const [name, nodes] of [
    ['Listening room', [card('a', rooms.path), card('b', lamps.path, 340, 40)]],
    ['Lamp shades', [note('n', 'Paper or linen?')]],
    ['Studio', [card('c', lamps.path)]],
  ] as const) {
    await new Promise((r) => setTimeout(r, 1100)); // file times have one-second resolution
    await api('/api/canvases', { method: 'POST', json: { name, doc: { nodes, edges: name === 'Listening room' ? [{ id: 'e', fromNode: 'a', toNode: 'b' }] : [] } } });
  }

  await presetCamera(page, 'listening-room', { x: 120, y: 90, scale: 0.75 });
  await page.goto(srv.url + '/canvases');
  const tile = page.getByTestId('canvas-list').locator('[data-canvas="listening-room"]');
  await expect(tile).toContainText('2 items, 1 arrow');
  await expect(tile.locator('time')).toHaveText(/just now|ago/);
  // the schematic preview draws the cards and the arrow
  await expect(tile.locator('.cv-tile-card')).toHaveCount(2);
  await expect(tile.locator('.cv-tile-edge')).toHaveCount(1);

  await tile.getByRole('link').first().click();
  await expect(page).toHaveURL(srv.url + '/canvases/listening-room');
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(await cameraOf(page)).toEqual({ x: 120, y: 90, scale: 0.75 });
});

test('an item on no canvas shows no "On canvases" list', async ({ page }) => {
  const vinyl = (await api('/api/items/vinyl-care')).item;
  await page.goto(`${srv.url}/item/${vinyl.id}`);
  await expect(page.getByTestId('backlinks')).toBeVisible();
  await expect(page.getByTestId('on-canvases')).toHaveCount(0);
});

test('"On canvases" lists each canvas and opens it with the card selected and in view', async ({ page }) => {
  const lamps = (await api('/api/items/what-makes-a-room-calm')).item;
  // Studio's camera looks far away from its card, so the card starts off screen.
  await presetCamera(page, 'studio', { x: -4000, y: -3000, scale: 1 });
  await page.goto(`${srv.url}/item/${lamps.id}`);
  const list = page.getByTestId('on-canvases');
  await expect(list).toBeVisible();
  await expect(list.getByRole('heading')).toHaveText('On canvases2');
  await expect(list.getByRole('link')).toHaveText(['Listening room', 'Studio']); // by name

  await list.getByRole('link', { name: 'Studio' }).click();
  // the hint is dropped from the URL once the canvas has it, so Back and reload keep the remembered view
  await expect(page).toHaveURL(srv.url + '/canvases/studio');
  const node = page.locator('[data-node-id="c"]');
  await expect(node).toHaveAttribute('data-selected', 'true');
  await expect(node).toBeFocused();
  await expect(node).toBeInViewport({ ratio: 1 });
  const viewport = (await page.getByTestId('canvas-plane').locator('..').boundingBox())!; // what the plane moves in
  const box = (await node.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(viewport.x);
  expect(box.y).toBeGreaterThanOrEqual(viewport.y);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.x + viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.y + viewport.height);
  // the camera moved only to reveal it; the zoom is the remembered one
  expect((await cameraOf(page)).scale).toBe(1);

  // Back returns to the item page; Forward opens the canvas at the view it was left at, nothing selected
  const revealed = await cameraOf(page);
  await page.goBack();
  await expect(page.getByTestId('on-canvases')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(srv.url + '/canvases/studio');
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(await cameraOf(page)).toEqual(revealed);
  await expect(node).not.toHaveAttribute('data-selected', 'true');
});

test('"On canvases" follows canvas changes without a reload', async ({ page }) => {
  const vinyl = (await api('/api/items/vinyl-care')).item;
  await page.goto(`${srv.url}/item/${vinyl.id}`);
  await expect(page.getByTestId('backlinks')).toBeVisible();
  await expect(page.getByTestId('on-canvases')).toHaveCount(0);

  await saveDoc('lamp-shades', [note('n', 'Paper or linen?'), card('v1', vinyl.path, 300), card('v2', vinyl.path, 600)]);
  const list = page.getByTestId('on-canvases');
  await expect(list.getByRole('link')).toHaveText(['Lamp shades2 cards']);

  // Opening a canvas with two cards for the item selects both.
  await list.getByRole('link').click();
  await expect(page).toHaveURL(srv.url + '/canvases/lamp-shades');
  await expect(page.locator('[data-node-id="v1"]')).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('[data-node-id="v2"]')).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('[data-node-id="n"]')).not.toHaveAttribute('data-selected', 'true');

  await page.goBack();
  await saveDoc('lamp-shades', [note('n', 'Paper or linen?')]);
  await expect(page.getByTestId('on-canvases')).toHaveCount(0);
});
