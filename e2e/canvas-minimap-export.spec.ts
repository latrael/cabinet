// Issues #49 (minimap) and #50 (export as PNG or PDF).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { largeCanvas, mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

const PORT = 4861;
let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

/** A saved link whose cover is on the web and was never cached (the e2e server is offline). */
const REMOTE_COVER = `---
id: 01KX0REMOTECOVER00000000000
type: link
title: Lantern with a remote cover
status: library
created: 2026-06-09T12:00:00Z
updated: 2026-06-09T12:00:00Z
cover: https://images.example.com/lantern.jpg
source:
  url: https://shop.example.com/lantern
  site: Example Lamp Shop
---

A lantern.
`;

test.beforeAll(async () => {
  lib = tempLibrary();
  writeFileSync(join(lib.dir, 'sources', 'lantern-remote-cover.md'), REMOTE_COVER);
  srv = await startCabinet(lib.dir, PORT);
  await api('/api/canvases');
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  const main = await api('/api/canvases/main');
  await api('/api/canvases/main', 'PUT', { doc: mainCanvasDoc(), baseHash: main.hash });
});

async function open(page: Page, slug = 'main') {
  await page.goto(`${srv.url}/canvases/${slug}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
}

/** The camera from the plane's transform. */
async function camera(page: Page) {
  const t = await page.getByTestId('canvas-plane').evaluate((el) => (el as HTMLElement).style.transform);
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t)!;
  return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
}

async function toggleMinimap(page: Page) {
  await page.getByTestId('zoom-level').click();
  await page.getByTestId('minimap-toggle').click();
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Buffer) {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** How many distinct colours a picture has (decoded by the browser): a blank export has one. */
async function colourCount(page: Page, bytes: Buffer, type: string) {
  return page.evaluate(
    async ({ b64, type }) => {
      const blob = await (await fetch(`data:${type};base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < d.length; i += 16) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      return seen.size;
    },
    { b64: bytes.toString('base64'), type },
  );
}

async function openExport(page: Page) {
  await page.getByRole('button', { name: /canvas menu/ }).click();
  await page.getByTestId('canvas-export').click();
  await expect(page.getByTestId('canvas-export-dialog')).toBeVisible();
}

async function download(page: Page, path: string) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByTestId('canvas-export-go').click()]);
  await file.saveAs(path);
  return { name: file.suggestedFilename(), bytes: readFileSync(path) };
}

// ------------------------------------------------------------ minimap (#49)

test('minimap: off by default, switched on from the zoom menu and remembered by the browser', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('minimap')).toHaveCount(0);
  await toggleMinimap(page);
  const map = page.getByTestId('minimap');
  await expect(map).toBeVisible();
  await expect(map).toHaveAttribute('aria-hidden', 'true');
  // Drawn: the canvas has more than its background.
  await expect
    .poll(() =>
      page.getByTestId('minimap-canvas').evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let painted = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
        return painted;
      }),
    )
    .toBeGreaterThan(200);

  await page.reload();
  await expect(page.getByTestId('minimap')).toBeVisible();
  await page.getByTestId('zoom-level').click();
  await expect(page.getByTestId('minimap-toggle')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('minimap-toggle').click();
  await expect(page.getByTestId('minimap')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('minimap')).toHaveCount(0);
});

test('minimap: dragging the view rectangle pans, clicking moves the view there', async ({ page }) => {
  await open(page);
  await toggleMinimap(page);
  const box = (await page.getByTestId('minimap-canvas').boundingBox())!;
  await page.getByRole('button', { name: 'Zoom to fit' }).first().click();
  await page.getByTestId('zoom-level').click();
  await page.getByRole('menuitem', { name: '100%' }).click();
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  const before = await camera(page);

  // The view rectangle is centred in the map when the view holds most of the cards: drag it right and down.
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 10, cy + 6, { steps: 3 });
  await page.mouse.move(cx + 20, cy + 12, { steps: 3 });
  await page.mouse.up();
  const dragged = await camera(page);
  expect(dragged.scale).toBe(before.scale);
  expect(dragged.x).toBeLessThan(before.x - 20); // the world moved left: the view went right
  expect(dragged.y).toBeLessThan(before.y - 10);

  // Click near the map's top-left corner: the view jumps there, keeping the zoom.
  await page.mouse.click(box.x + 6, box.y + 6);
  const jumped = await camera(page);
  expect(jumped.scale).toBe(before.scale);
  expect(jumped.x).toBeGreaterThan(dragged.x + 50);
  expect(jumped.y).toBeGreaterThan(dragged.y);
  // The canvas never saw a click: nothing got selected or deselected by the map.
  await expect(page.locator('.cv-node[data-selected]')).toHaveCount(0);
});

test('minimap: hidden on phones, along with its switch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('cabinet.canvas.minimap', '1'));
  await open(page);
  await expect(page.getByTestId('minimap')).toBeHidden();
  await page.getByTestId('zoom-level').click();
  await expect(page.getByRole('menuitem', { name: 'Zoom to fit' })).toBeVisible();
  await expect(page.getByTestId('minimap-toggle')).toBeHidden();
});

test('minimap: stays responsive on a 5,000-card canvas', async ({ page }) => {
  const created = await api('/api/canvases', 'POST', { name: 'Huge', doc: largeCanvas(5000, 2000) });
  await page.addInitScript(() => localStorage.setItem('cabinet.canvas.minimap', '1'));
  await open(page, created.slug);
  await expect(page.getByTestId('minimap')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+0');
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  const box = (await page.getByTestId('minimap-canvas').boundingBox())!;
  const before = await camera(page);
  const start = Date.now();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width / 2 - i * 2, box.y + box.height / 2 - i);
  await page.mouse.up();
  const elapsed = Date.now() - start;
  const after = await camera(page);
  expect(after.x).not.toBe(before.x);
  expect(elapsed).toBeLessThan(4000);
  // Virtualised: only cards near the view are in the page, even with the minimap drawing all 5,000.
  expect(await page.locator('.cv-node').count()).toBeLessThan(400);
});

// ------------------------------------------------------------ export (#50)

test('export the whole canvas as a PNG: real cards at the chosen scale', async ({ page }, info) => {
  await open(page);
  await openExport(page);
  const dialog = page.getByTestId('canvas-export-dialog');
  await expect(dialog.getByRole('radio', { name: 'Whole canvas' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /Selection/ })).toBeDisabled();
  await dialog.getByRole('radio', { name: '1×', exact: true }).check();
  const summary = (await page.getByTestId('canvas-export-summary').textContent())!;
  const [, w1, h1] = /([\d,]+) × ([\d,]+) px/.exec(summary)!.map((s) => s.replace(/,/g, ''));
  await dialog.getByRole('radio', { name: '2×', exact: true }).check();
  await expect(page.getByTestId('canvas-export-summary')).toContainText(`${(Number(w1) * 2).toLocaleString('en-US')} ×`);

  const file = await download(page, info.outputPath('main.png'));
  expect(file.name).toBe('Main.png');
  const size = pngSize(file.bytes);
  expect(size).toEqual({ width: Number(w1) * 2, height: Number(h1) * 2 });
  expect(file.bytes.length).toBeGreaterThan(40_000);
  expect(await colourCount(page, file.bytes, 'image/png')).toBeGreaterThan(200);
  await expect(page.getByTestId('canvas-export-dialog')).toHaveCount(0);
  await expect(page.getByText('Exported “Main.png”.')).toBeVisible();
});

test('export the selection as a PDF, one page or tiled', async ({ page }, info) => {
  await open(page);
  await page.locator('[data-node-id="n-calm"]').click();
  await page.locator('[data-node-id="n-primer"]').click({ modifiers: ['Shift'] });
  await openExport(page);
  const dialog = page.getByTestId('canvas-export-dialog');
  await expect(dialog.getByRole('radio', { name: 'Selection (2)' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
  await expect(dialog.getByRole('radio', { name: 'One page' })).toBeChecked();
  await expect(page.getByTestId('canvas-export-summary')).toContainText('2 cards, 1 arrow. One page, fitted to the content.');
  const one = await download(page, info.outputPath('selection.pdf'));
  expect(one.name).toBe('Main (selection).pdf');
  const text = one.bytes.toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(text).toContain('/Count 1');
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  expect(one.bytes.length).toBeGreaterThan(20_000);

  // The whole canvas on A4 pages.
  await openExport(page);
  await dialog.getByRole('radio', { name: 'Whole canvas' }).check();
  await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
  await dialog.getByRole('radio', { name: 'A4 pages', exact: true }).check();
  const summary = (await page.getByTestId('canvas-export-summary').textContent())!;
  const pages = Number(/(\d+) A4 pages?/.exec(summary)![1]);
  expect(pages).toBeGreaterThan(1);
  const tiled = await download(page, info.outputPath('tiled.pdf'));
  expect(tiled.name).toBe('Main.pdf');
  expect(tiled.bytes.toString('latin1')).toContain(`/Count ${pages}`);
  expect(tiled.bytes.toString('latin1').match(/\/MediaBox \[0 0 841\.89 595\.28\]|\/MediaBox \[0 0 595\.28 841\.89\]/g)).toHaveLength(pages);
});

test('export includes library pictures and skips remote pictures that are not cached, saying so', async ({ page }, info) => {
  const main = await api('/api/canvases/main');
  const doc = mainCanvasDoc();
  doc.nodes.push({ id: 'n-remote', type: 'file', file: 'sources/lantern-remote-cover.md', x: 1100, y: 104, width: 260, height: 260 });
  await api('/api/canvases/main', 'PUT', { doc, baseHash: main.hash });
  await open(page);
  await expect(page.locator('[data-node-id="n-remote"]')).toContainText('Lantern with a remote cover');
  await openExport(page);
  const file = await download(page, info.outputPath('pictures.png'));
  expect(pngSize(file.bytes).width).toBeGreaterThan(2000);
  await expect(page.getByText('1 picture from the web wasn’t saved offline, so it was left out.')).toBeVisible();
});
