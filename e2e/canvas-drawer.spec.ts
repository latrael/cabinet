// Issue #36: the library drawer on the canvas: open and close, filter, chips, paging, the three
// states, drag and click to add, items already on the canvas, multi-select, groups, keyboard
// and the phone bottom sheet.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasNode } from '../packages/core/src/canvas.ts';
import { drawerSettled, mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';


let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir);
  await api('/api/canvases'); // Main comes with the sample library; seeded if not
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

const file = (): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', 'main.canvas'), 'utf8'));
const fileNodes = (path: string) => file().nodes.filter((n) => n.type === 'file' && n.file === path);
const drawer = (page: Page) => page.getByTestId('canvas-library-drawer');
const libraryButton = (page: Page) => page.getByTestId('canvas-library-button');
const filter = (page: Page) => page.getByRole('combobox', { name: 'Filter library' });
const row = (page: Page, name: string | RegExp) => drawer(page).getByRole('option', { name });
const overlaps = (a: CanvasNode, b: CanvasNode) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

async function open(page: Page) {
  await page.goto(`${srv.url}/canvases/main`);
  await expect(page.getByTestId('canvas')).toBeVisible();
}

async function openDrawer(page: Page) {
  await libraryButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await expect(row(page, 'Add Vinyl care')).toBeVisible();
  await drawerSettled(page); // so clicks land where the rows end up
}

/** Drag a row with the mouse (Chromium turns this into HTML drag and drop) to a client point. */
async function dragRow(page: Page, from: Locator, x: number, y: number, whileOver?: () => Promise<void>) {
  // The list updates a moment after the filter changes (debounced, and the old rows stay until the
  // new ones arrive): measure the row only once it is settled, or it moves away from the pointer.
  await expect(page.getByRole('listbox', { name: 'Library items' })).not.toHaveAttribute('aria-busy', 'true');
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x - 20, y - 20, { steps: 12 });
  await page.mouse.move(x, y, { steps: 4 });
  await whileOver?.();
  await page.mouse.up();
}

test('L, the button and Esc open and close it, focus moves in and back, and it stays open for the session', async ({ page }) => {
  await open(page);
  await expect(drawer(page)).toBeHidden();

  await libraryButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await expect(libraryButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(filter(page)).toBeFocused();
  await expect(drawer(page).getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(drawer(page)).toContainText('Drag onto the canvas, or click to add at the centre.');
  // The drawer is 330px over the right edge; the Library button is in the dock, clear of it.
  const d = (await drawer(page).boundingBox())!;
  const btn = (await libraryButton(page).boundingBox())!;
  expect(d.width).toBe(330);
  expect(btn.x + btn.width).toBeLessThanOrEqual(d.x - 8);

  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();
  await expect(libraryButton(page)).toBeFocused();
  await expect(libraryButton(page)).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('region', { name: 'Canvas Main' }).focus();
  await page.keyboard.press('l');
  await expect(drawer(page)).toBeVisible();
  await expect(filter(page)).toBeFocused();
  await drawer(page).getByRole('button', { name: 'Close library' }).click();
  await expect(drawer(page)).toBeHidden();
  await expect(libraryButton(page)).toBeFocused();

  // Esc from the canvas closes it too, once nothing is selected.
  await page.keyboard.press('l');
  await expect(drawer(page)).toBeVisible();
  await page.getByRole('region', { name: 'Canvas Main' }).focus();
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();

  // Remembered for the session.
  await libraryButton(page).click();
  await page.reload();
  await expect(drawer(page)).toBeVisible();
});

test('filter, chips and exclusions work against the real library', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  const options = drawer(page).getByRole('option');

  // Everything: newest first, no projects, collections or memories.
  expect(await options.count()).toBeGreaterThan(10);
  const kinds = await drawer(page).locator('.cv-lib-meta > span:first-child').allTextContents();
  for (const k of ['Project', 'Collection', 'Memory']) expect(kinds).not.toContain(k);
  await expect(drawer(page).getByRole('option', { name: /Reading corner|Listening rooms essay/ })).toHaveCount(0);

  await expect(drawer(page).getByRole('button', { name: 'Inbox 2' })).toBeVisible();
  await drawer(page).getByRole('button', { name: 'Inbox 2' }).click();
  await expect(options).toHaveCount(2);
  await expect(row(page, /Choosing bulb colour temperature/)).toBeVisible();
  await expect(row(page, /Wabi-sabi in small spaces/)).toBeVisible();

  await drawer(page).getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(options).toHaveCount(4);
  // A note of your own has nowhere it came from; a source always says so.
  await expect(drawer(page).locator('.cv-lib-source')).toHaveCount(0);

  await drawer(page).getByRole('button', { name: 'Sources' }).click();
  await expect(row(page, 'Add Vinyl care')).toHaveCount(0);
  await expect(row(page, 'Add How a lacquer master is cut')).toBeVisible();

  await drawer(page).getByRole('button', { name: 'Everything' }).click();
  await filter(page).fill('lacquer');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveAccessibleName('Add How a lacquer master is cut');
  await expect(options.first()).toContainText('Reading');
  await expect(options.first()).toContainText('YouTube');
  await expect(filter(page)).toBeFocused();

  await filter(page).fill('qqxzzv');
  await expect(drawer(page).getByText('No items to add.')).toBeVisible();
});

test('loading skeleton, and the error state retries', async ({ page }) => {
  let fail = true;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await page.route(/\/api\/items\?.*offset=0/, async (route) => {
    await gate;
    if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' });
    return route.continue();
  });
  await open(page);
  await libraryButton(page).click();
  await expect(drawer(page).getByRole('status', { name: 'Loading the library' })).toBeVisible();
  release();
  await expect(drawer(page).getByText('Could not load the library.')).toBeVisible({ timeout: 15_000 });
  fail = false;
  await drawer(page).getByRole('button', { name: 'Retry' }).click();
  await expect(row(page, 'Add Vinyl care')).toBeVisible();
});

test('drag a filtered item onto the canvas: dashed preview, snapped drop, still there after reload', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  await filter(page).fill('listening bar');
  const source = row(page, 'Add Listening bar counter');
  await expect(source).toBeVisible();
  const vp = (await page.getByRole('region', { name: 'Canvas Main' }).boundingBox())!;
  const x = vp.x + 200;
  const y = vp.y + vp.height - 160;
  await dragRow(page, source, x, y, async () => {
    await expect(page.getByTestId('canvas-drop-preview')).toBeVisible();
    await expect(page.getByTestId('canvas-drop-preview')).toContainText('Release to place here');
    await expect(page.locator('.cv-drop-box')).toHaveCount(1);
  });
  await expect(page.getByTestId('canvas-drop-preview')).toHaveCount(0);
  await expect.poll(() => fileNodes('sources/listening-bar-counter.md').length).toBe(1);
  const [node] = fileNodes('sources/listening-bar-counter.md');
  expect(Math.abs(node.x % 8)).toBe(0);
  expect(Math.abs(node.y % 8)).toBe(0);
  // Centred on the drop point.
  const el = page.locator(`[data-node-id="${node.id}"]`);
  const b = (await el.boundingBox())!;
  expect(Math.abs(b.x + b.width / 2 - x)).toBeLessThan(12);
  expect(Math.abs(b.y + b.height / 2 - y)).toBeLessThan(12);
  await expect(row(page, 'Show Listening bar counter on the canvas')).toContainText('On canvas');

  await page.reload();
  await expect(page.locator(`[data-node-id="${node.id}"]`)).toContainText('Listening bar counter');
});

test('something from the sidebar, or a list, can be dropped on the canvas', async ({ page }) => {
  await open(page);
  const vp = (await page.getByRole('region', { name: 'Canvas Main' }).boundingBox())!;
  const at = { x: vp.x + vp.width - 220, y: vp.y + 200 };
  const from = page.getByTestId('kinds').getByRole('link', { name: 'Reading corner', exact: true });
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x - 20, at.y - 20, { steps: 12 });
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expect(page.getByTestId('canvas-drop-preview')).toContainText('Release to place here');
  await page.mouse.up();
  const path = (await api('/api/resolve?ref=reading-corner')).item.path as string;
  await expect.poll(() => fileNodes(path).length).toBe(1);
  const [node] = fileNodes(path);
  await expect(page.locator(`[data-node-id="${node.id}"]`)).toContainText('Reading corner');
  // It came with its picture, so the card is tall enough to show it.
  expect(node.height).toBeGreaterThanOrEqual(200);
  await expect(page.locator(`[data-node-id="${node.id}"] .cv-cover img`)).toBeVisible();

  // A place has nothing to put on a canvas.
  const home = (await page.getByTestId('sidebar').getByRole('link', { name: 'Today' }).boundingBox())!;
  await page.mouse.move(home.x + 40, home.y + home.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x - 20, at.y + 300, { steps: 12 });
  await page.mouse.move(at.x, at.y + 320, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText('Only things in your library can go on a canvas')).toBeVisible();
  expect(file().nodes).toHaveLength(8);
});

test('click adds at the visible centre without overlapping, and reveals the card', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  await row(page, 'Add Vinyl care').click();
  await expect.poll(() => fileNodes('notes/vinyl-care.md').length).toBe(1);
  const doc = file();
  const [node] = fileNodes('notes/vinyl-care.md');
  for (const other of doc.nodes) if (other.id !== node.id && other.type !== 'group') expect(overlaps(node, other)).toBe(false);
  const card = page.locator(`[data-node-id="${node.id}"]`);
  await expect(card).toHaveAttribute('data-selected', 'true');
  const b = (await card.boundingBox())!;
  const vp = (await page.getByRole('region', { name: 'Canvas Main' }).boundingBox())!;
  const d = (await drawer(page).boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(vp.x);
  expect(b.y).toBeGreaterThanOrEqual(vp.y);
  expect(b.x + b.width).toBeLessThanOrEqual(d.x);
  expect(b.y + b.height).toBeLessThanOrEqual(vp.y + vp.height);
  await expect(page.getByTestId('canvas-announcer')).toContainText('Added Vinyl care to the canvas');
  // One undo removes it.
  await page.getByRole('region', { name: 'Canvas Main' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => fileNodes('notes/vinyl-care.md').length).toBe(0);
});

test('rows already on the canvas are marked, centre the card on click, and Alt adds a copy', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  const placed = row(page, 'Show Japanese listening rooms on the canvas');
  await expect(placed).toContainText('On canvas');
  await expect(placed).toHaveAttribute('data-placed', 'true');
  await placed.click();
  const card = page.locator('[data-node-id="n-rooms"]');
  await expect(card).toHaveAttribute('data-selected', 'true');
  // Centred in the visible part of the canvas (left of the drawer).
  const vp = (await page.getByRole('region', { name: 'Canvas Main' }).boundingBox())!;
  const d = (await drawer(page).boundingBox())!;
  const b = (await card.boundingBox())!;
  expect(Math.abs(b.x + b.width / 2 - (vp.x + (d.x - vp.x) / 2))).toBeLessThan(4);
  expect(Math.abs(b.y + b.height / 2 - (vp.y + vp.height / 2))).toBeLessThan(4);
  expect(fileNodes('sources/japanese-listening-rooms.md')).toHaveLength(1);

  await placed.click({ modifiers: ['Alt'] });
  await expect.poll(() => fileNodes('sources/japanese-listening-rooms.md').length).toBe(2);
});

test('shift-click several rows, then drag: the cards land in a grid', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  await row(page, 'Add Vinyl care').click({ modifiers: ['Shift'] });
  await row(page, 'Add Sourdough log').click({ modifiers: ['Shift'] });
  await row(page, 'Add Useful or beautiful').click({ modifiers: ['Shift'] });
  await expect(drawer(page).getByRole('option', { selected: true })).toHaveCount(3);
  expect(file().nodes).toHaveLength(7); // shift-click selects, it does not add

  const vp = (await page.getByRole('region', { name: 'Canvas Main' }).boundingBox())!;
  await dragRow(page, row(page, 'Add Sourdough log'), vp.x + 260, vp.y + vp.height - 260, async () => {
    await expect(page.locator('.cv-drop-box')).toHaveCount(3);
  });
  await expect.poll(() => file().nodes.length).toBe(10);
  const added = ['notes/vinyl-care.md', 'notes/sourdough-log.md', 'sources/morris-useful-beautiful.md'].map((p) => fileNodes(p)[0]);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(overlaps(added[i], added[j])).toBe(false);
  expect(new Set(added.map((n) => n.y)).size).toBe(2); // two rows: 2 + 1
  expect(new Set(added.map((n) => n.x)).size).toBe(2); // two columns
  await expect(drawer(page).getByRole('option', { selected: true })).toHaveCount(0);
});

test('dropping onto a group puts the card inside it, so it moves with the group', async ({ page }) => {
  await open(page);
  await openDrawer(page);
  const g = (await page.locator('[data-node-id="g-lighting"]').boundingBox())!;
  // An empty patch inside the frame, under the bulb card (world 450, 440).
  const x = g.x + (410 / 560) * g.width;
  const y = g.y + (260 / 320) * g.height;
  await dragRow(page, row(page, 'Add Sourdough log'), x, y, async () => {
    await expect(page.getByTestId('canvas-drop-preview')).toContainText('Release to place in Lighting');
    await expect(page.locator('.cv-drop-group')).toHaveCount(1);
  });
  await expect.poll(() => fileNodes('notes/sourdough-log.md').length).toBe(1);
  const doc = file();
  const group = doc.nodes.find((n) => n.id === 'g-lighting')!;
  const [card] = fileNodes('notes/sourdough-log.md');
  for (const n of [card]) {
    expect(n.x).toBeGreaterThanOrEqual(group.x);
    expect(n.y).toBeGreaterThanOrEqual(group.y);
    expect(n.x + n.width).toBeLessThanOrEqual(group.x + group.width);
    expect(n.y + n.height).toBeLessThanOrEqual(group.y + group.height);
  }
});

test('everything works by keyboard: listbox, Enter adds, Shift extends, Esc closes', async ({ page }) => {
  await open(page);
  await page.getByRole('region', { name: 'Canvas Main' }).focus();
  await page.keyboard.press('l');
  await expect(filter(page)).toBeFocused();
  await page.keyboard.type('vinyl care');
  await expect(drawer(page).getByRole('option').first()).toHaveAccessibleName('Add Vinyl care');
  await page.keyboard.press('ArrowDown');
  await expect(filter(page)).toBeFocused();
  await expect(filter(page)).toHaveAttribute('aria-activedescendant', /.+/);
  await page.keyboard.press('Enter');
  await expect.poll(() => fileNodes('notes/vinyl-care.md').length).toBe(1);
  await expect(row(page, 'Show Vinyl care on the canvas')).toBeVisible();

  // Multi-select from the keyboard: Shift+Down extends, Enter adds them in a grid.
  await filter(page).fill('sourdough');
  await expect(row(page, 'Add Sourdough log')).toBeVisible();
  await page.keyboard.press('Tab'); // to the first chip
  await expect(drawer(page).getByRole('button', { name: 'Everything' })).toBeFocused();
  await drawer(page).getByRole('listbox').focus();
  await page.keyboard.press('Home');
  await expect(drawer(page).getByRole('option').first()).toHaveAccessibleName(/^Add Sourdough/);
  await page.keyboard.press('Shift+ArrowDown');
  await expect(drawer(page).getByRole('option', { selected: true })).toHaveCount(2);
  const before = file().nodes.length;
  await page.keyboard.press('Enter');
  await expect.poll(() => file().nodes.length).toBe(before + 2);
  // Keys in the drawer do not reach the canvas: Delete does not remove the new cards.
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  expect(file().nodes.length).toBe(before + 2);

  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();
  await expect(libraryButton(page)).toBeFocused();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a bottom sheet with tap to add', async ({ page }) => {
    await open(page);
    await libraryButton(page).tap();
    await expect(drawer(page)).toBeVisible();
    await expect(row(page, 'Add Vinyl care')).toBeVisible();
    // The sheet rises from the bottom of the canvas, which ends at the app's tab bar.
    const bottom = 844 - (await page.getByTestId('tabbar').boundingBox())!.height;
    await expect.poll(async () => (await drawer(page).boundingBox())!.y + (await drawer(page).boundingBox())!.height).toBeCloseTo(bottom, 0);
    const d = (await drawer(page).boundingBox())!;
    expect(d.width).toBe(390);
    expect(d.y + d.height).toBeCloseTo(bottom, 0);
    expect(d.height / 844).toBeGreaterThan(0.55);
    expect(d.height / 844).toBeLessThan(0.65);
    await expect(drawer(page)).toContainText('Tap an item to add it at the centre.');
    await expect(row(page, 'Add Vinyl care')).toHaveAttribute('draggable', 'false');
    await row(page, 'Add Vinyl care').tap();
    await expect.poll(() => fileNodes('notes/vinyl-care.md').length).toBe(1);
    // It lands in the part of the canvas above the sheet.
    const [node] = fileNodes('notes/vinyl-care.md');
    const b = (await page.locator(`[data-node-id="${node.id}"]`).boundingBox())!;
    expect(b.y + b.height / 2).toBeLessThan(d.y);
  });
});

test('paging: 40 at a time, more as the list scrolls', async ({ page }) => {
  for (let i = 0; i < 45; i++) await api('/api/items', 'POST', { type: 'note', title: `Paging note ${String(i).padStart(2, '0')}` });
  await open(page);
  await libraryButton(page).click();
  const options = drawer(page).getByRole('option');
  await expect(options).toHaveCount(40);
  await options.last().scrollIntoViewIfNeeded();
  await expect.poll(() => options.count()).toBeGreaterThan(55);
});
