// Issue #32: the Canvases sidebar section, the list page, the full-bleed canvas route,
// create / rename / duplicate / delete, "Canvas not found" and the ⌘K commands.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => blockInternet(page));

const canvasFile = (slug: string) => join(lib.dir, 'canvases', `${slug}.canvas`);
/** The sidebar's Canvas place: current on the list and on every canvas. */
const canvasPlace = (page: Page) => page.getByTestId('sidebar').getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Canvas' });

test('the list and creating a canvas that opens at once', async ({ page }) => {
  await page.goto(srv.url + '/canvases');
  await expect(page.getByRole('heading', { name: 'Canvases', level: 1 })).toBeVisible();
  const list = page.getByTestId('canvas-list');
  // The sample library comes with "Main" (mockup 01).
  await expect(list.locator('[data-canvas="main"]')).toContainText('Main');
  await expect(list.locator('[data-canvas="main"]')).toContainText(/7 items · 4 arrows · edited /);
  await expect(canvasPlace(page)).toHaveAttribute('aria-current', 'page');

  await page.getByTestId('new-canvas').click();
  const dialog = page.getByTestId('canvas-dialog');
  await expect(dialog.getByLabel('Name')).toHaveValue('Untitled canvas');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases/untitled-canvas');
  await expect(page.getByTestId('canvas-name')).toContainText('Untitled canvas');
  await expect(page.getByTestId('canvas-empty')).toContainText('An empty canvas');
  await expect(canvasPlace(page)).toHaveAttribute('data-status', 'active');
  expect(existsSync(canvasFile('untitled-canvas'))).toBe(true);

  // A duplicate name gets a number.
  await page.waitForTimeout(1100); // file times have one-second resolution
  await canvasPlace(page).click();
  await page.getByTestId('new-canvas').click();
  await page.getByTestId('canvas-dialog').getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases/untitled-canvas-2');
  await expect(page.getByTestId('canvas-name')).toContainText('Untitled canvas 2');
});

test('rename in the name chip updates the URL and list without a reload', async ({ page }) => {
  await page.goto(srv.url + '/canvases/untitled-canvas-2');
  await page.getByRole('button', { name: /canvas menu/ }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const input = page.getByRole('textbox', { name: 'Canvas name' });
  await input.fill('Listening room');
  await input.press('Enter');
  await expect(page).toHaveURL(srv.url + '/canvases/listening-room');
  await expect(page.getByTestId('canvas-name')).toContainText('Listening room');
  expect(existsSync(canvasFile('listening-room'))).toBe(true);
  expect(existsSync(canvasFile('untitled-canvas-2'))).toBe(false);

  await canvasPlace(page).click();
  await expect(page).toHaveURL(srv.url + '/canvases');
  await expect(page.getByTestId('canvas-list').locator('[data-canvas="listening-room"]')).toContainText('Listening room');

  // Rename and duplicate from a tile's menu.
  await page.getByRole('button', { name: 'Untitled canvas: more' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByTestId('canvas-dialog').getByLabel('Name').fill('Bread notes');
  await page.getByTestId('canvas-dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByTestId('canvas-list').locator('[data-canvas="bread-notes"]')).toContainText('Bread notes');

  await page.getByRole('button', { name: 'Bread notes: more' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('canvas-list').locator('[data-canvas="bread-notes-copy"]')).toContainText('Bread notes copy');
});

test('delete asks first, mentions git history, removes the file and returns to the list', async ({ page }) => {
  await page.goto(srv.url + '/canvases/bread-notes-copy');
  await page.getByRole('button', { name: /canvas menu/ }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  const dialog = page.getByTestId('canvas-dialog');
  await expect(dialog).toContainText('Delete “Bread notes copy”?');
  await expect(dialog).toContainText('restored from git history');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(existsSync(canvasFile('bread-notes-copy'))).toBe(true);

  await page.getByRole('button', { name: /canvas menu/ }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByTestId('canvas-dialog').getByRole('button', { name: 'Delete canvas' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases');
  expect(existsSync(canvasFile('bread-notes-copy'))).toBe(false);
  await expect(page.getByTestId('canvas-list').locator('[data-canvas="bread-notes-copy"]')).toHaveCount(0);
});

test('a canvas that does not exist shows a plain message with a link back', async ({ page }) => {
  await page.goto(srv.url + '/canvases/no-such-canvas');
  const message = page.getByTestId('canvas-not-found');
  await expect(message).toContainText('Canvas not found');
  await message.getByRole('link', { name: 'All canvases' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases');
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
] as const) {
  test(`the canvas fills the main area edge to edge with no scrollbar at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(srv.url + '/canvases/main');
    const canvas = page.getByTestId('canvas');
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    const main = (await page.locator('main.app-main').boundingBox())!;
    expect(box.x).toBeCloseTo(main.x, 0);
    expect(box.width).toBeCloseTo(main.width, 0);
    expect(box.y).toBe(0);
    // On a phone the tab bar sits under the canvas.
    const tabbar = width <= 760 ? (await page.getByTestId('tabbar').boundingBox())!.height : 0;
    expect(box.height).toBeCloseTo(height - tabbar, 0);
    const scroll = await page.evaluate(() => ({
      v: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      h: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(scroll.v).toBeLessThanOrEqual(0);
    expect(scroll.h).toBeLessThanOrEqual(0);
    if (width <= 760) {
      // Phone: the tab bar stays; the toolbar moves to the bottom above the zoom control.
      const toolbar = (await page.getByRole('toolbar', { name: 'Canvas tools' }).boundingBox())!;
      const zoom = (await page.getByRole('group', { name: 'Zoom' }).boundingBox())!;
      expect(toolbar.y + toolbar.height).toBeLessThan(zoom.y);
      expect(toolbar.y).toBeGreaterThan(height / 2);
      await expect(page.getByTestId('tabbar').getByRole('link', { name: 'Canvas' })).toHaveAttribute('data-status', 'active');
    }
  });
}

test('⌘K creates and opens canvases', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('textbox', { name: 'Command' }).fill('canvas');
  await page.getByRole('button', { name: 'New canvas' }).click();
  const dialog = page.getByTestId('canvas-dialog');
  await dialog.getByLabel('Name').fill('From the palette');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases/from-the-palette');

  await page.goto(srv.url + '/');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('textbox', { name: 'Command' }).fill('open canvas');
  await page.getByRole('button', { name: 'Open canvas…' }).click();
  await page.getByRole('textbox', { name: 'Canvas name' }).fill('listen');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/canvases/listening-room');

  // Typing a canvas name offers it directly.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('textbox', { name: 'Command' }).fill('Bread');
  await page.getByRole('button', { name: 'Open canvas “Bread notes”' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases/bread-notes');
});

test('focus order and visible focus rings on the list', async ({ page }) => {
  await page.goto(srv.url + '/canvases');
  const ring = (loc: ReturnType<Page['locator']>) => loc.evaluate((el) => getComputedStyle(el).outlineStyle);
  const newButton = page.getByTestId('new-canvas');
  await newButton.focus();
  await page.keyboard.press('Tab');
  const firstTile = page.getByTestId('canvas-list').locator('.cv-tile-link').first();
  await expect(firstTile).toBeFocused();
  expect(await ring(firstTile)).not.toBe('none');
  await page.keyboard.press('Tab');
  const menu = page.getByTestId('canvas-list').locator('.cv-tile-menu').first();
  await expect(menu).toBeFocused();
  expect(await ring(menu)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('Escape');
});

test('the empty state is the New canvas tile and one sentence', async ({ page }) => {
  // Ask the server which canvases exist rather than reading the page, which may not have
  // rendered its list yet.
  const { canvases } = (await (await fetch(`${srv.url}/api/canvases`)).json()) as { canvases: Array<{ slug: string }> };
  expect(canvases.length).toBeGreaterThan(0);
  for (const { slug } of canvases) {
    const r = await fetch(`${srv.url}/api/canvases/${slug}`, { method: 'DELETE' });
    expect(r.ok).toBe(true);
  }
  expect((await (await fetch(`${srv.url}/api/canvases`)).json()).canvases).toEqual([]);
  await page.goto(srv.url + '/canvases');
  await expect(page.getByTestId('canvas-list').locator('[data-canvas]')).toHaveCount(0);
  await expect(page.getByTestId('new-canvas-tile')).toBeVisible();
  await expect(page.getByText('Lay out what you have saved and draw the connections between things.')).toBeVisible();
});
