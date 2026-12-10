// Bug sweep of the canvas: autosave races, renames and deletes from elsewhere, phone layout.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CanvasDocument } from '../packages/core/src/canvas.ts';
import { mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

const PORT = 4861;
let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};
const file = (slug = 'main'): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', `${slug}.canvas`), 'utf8'));
const xOf = (id: string, slug = 'main') => file(slug).nodes.find((n) => n.id === id)?.x;
const status = (page: Page) => page.getByTestId('save-status');
const unsavedKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cabinet.canvas.unsaved.')));

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir, PORT);
  await api('/api/canvases');
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  const list = (await api('/api/canvases')).canvases as Array<{ slug: string }>;
  if (!list.some((c) => c.slug === 'main')) await api('/api/canvases', 'POST', { name: 'Main' });
  const main = await api('/api/canvases/main');
  await api('/api/canvases/main', 'PUT', { doc: mainCanvasDoc(), baseHash: main.hash });
});

async function open(page: Page, slug = 'main') {
  await page.goto(`${srv.url}/canvases/${slug}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
}

test('an edit made while a save is in flight is saved too', async ({ page }) => {
  await open(page);
  // Slow saves down so the second nudge lands while the first save is on its way.
  await page.route('**/api/canvases/main', async (route) => {
    if (route.request().method() === 'PUT') await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  const x = xOf('n-primer')!;
  await page.locator('[data-node-id="n-primer"]').click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-testid="save-status"]')?.getAttribute('data-status'))).toBe('saving');
  await page.waitForTimeout(550); // the first save is in flight now
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => xOf('n-primer'), { timeout: 6000 }).toBe(x + 32);
  await expect(status(page)).toHaveAttribute('data-status', 'saved');
});

test('unsaved edits recovered on open are saved and the status settles', async ({ page }) => {
  await open(page);
  const current = await api('/api/canvases/main');
  const doc: CanvasDocument = structuredClone(current.doc);
  doc.nodes.find((n) => n.id === 'n-primer')!.x += 40;
  await page.evaluate(([d, h]) => localStorage.setItem('cabinet.canvas.unsaved.main', JSON.stringify({ doc: d, baseHash: h, at: Date.now() })), [doc, current.hash] as const);
  await open(page);
  await expect.poll(() => xOf('n-primer')).toBe(doc.nodes.find((n) => n.id === 'n-primer')!.x);
  await expect(status(page)).toHaveAttribute('data-status', 'saved');
  expect(await unsavedKeys(page)).toEqual([]);
});

test('a rename from elsewhere keeps unsaved edits and follows the canvas', async ({ page }) => {
  await open(page);
  const x = xOf('n-primer')!;
  await page.locator('[data-node-id="n-primer"]').click();
  await page.keyboard.press('ArrowRight');
  await api('/api/canvases/main/rename', 'POST', { name: 'Moved board' }); // before the 400 ms autosave
  await expect(page).toHaveURL(/\/canvases\/moved-board$/);
  await expect.poll(() => xOf('n-primer', 'moved-board')).toBe(x + 16);
  await expect(status(page)).toHaveAttribute('data-status', 'saved');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await unsavedKeys(page)).toEqual([]);
  await api('/api/canvases/moved-board/rename', 'POST', { name: 'Main' });
  await expect(page).toHaveURL(/\/canvases\/main$/);
});

test('a canvas deleted elsewhere does not hand its unsaved edits to a new one with the same name', async ({ page }) => {
  await api('/api/canvases', 'POST', { name: 'Scratch' });
  await open(page, 'scratch');
  await page.keyboard.press('n');
  await page.keyboard.press('Enter');
  await page.keyboard.type('draft');
  await page.keyboard.press('Escape');
  await api('/api/canvases/scratch', 'DELETE');
  await expect(page).toHaveURL(/\/canvases$/);
  expect(await unsavedKeys(page)).toEqual([]);
  await api('/api/canvases', 'POST', { name: 'Scratch' });
  await open(page, 'scratch');
  await page.waitForTimeout(600);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(file('scratch').nodes).toHaveLength(0);
  await api('/api/canvases/scratch', 'DELETE');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the selection bar fits the screen', async ({ page }) => {
    await open(page);
    await page.locator('[data-node-id="n-primer"]').tap();
    const bar = page.locator('.cv-selection-bar');
    await expect(bar.getByRole('button', { name: 'Remove' })).toBeVisible();
    const box = (await bar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const remove = (await bar.getByRole('button', { name: 'Remove' }).boundingBox())!;
    expect(remove.x + remove.width).toBeLessThanOrEqual(390);
  });
});
