// Issue #37: whole-feature journeys on a real server and browser, the canvas screenshots for the
// README, and the accessibility checks. The narrower behaviour of each part is covered by the
// canvas-pages, -engine, -cards, -arrows and -drawer specs; these flows tie them together:
//
//   1. create a canvas, add three items, move, connect, label, reload: the file matches the screen
//   6. external edits written straight to the `.canvas` file on disk, clean and with a conflict
//   7. an item renamed (its card keeps working) and deleted (the Missing state)
//   9. keyboard only: create, place, connect and label two cards
//  10. phone (390×844): open, pan, pinch, add from the sheet
//
// plus the Mac app's View menu zoom contract and the accessibility checks.

import { readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { serializeCanvas, type CanvasDocument, type CanvasNode } from '../packages/core/src/canvas.ts';
import { sampleCanvas } from '../packages/core/src/sample.ts';
import { drawerSettled, expectOpened } from './fixtures/canvas.ts';
import { blockInternet, shot, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

async function putCanvas(slug: string, doc: CanvasDocument) {
  const current = await api(`/api/canvases/${slug}`);
  await api(`/api/canvases/${slug}`, 'PUT', { doc, baseHash: current.hash });
}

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
const file = (slug = 'main'): CanvasDocument => JSON.parse(readFileSync(canvasFile(slug), 'utf8'));
const nodeIn = (id: string, slug = 'main'): CanvasNode | undefined => file(slug).nodes.find((n) => n.id === id);
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const status = (page: Page) => page.getByTestId('save-status');
const drawer = (page: Page) => page.getByTestId('canvas-library-drawer');
const row = (page: Page, name: string | RegExp) => drawer(page).getByRole('option', { name });
const region = (page: Page, name: string) => page.getByRole('region', { name: `Canvas ${name}` });

async function open(page: Page, slug = 'main') {
  await page.goto(`${srv.url}/canvases/${slug}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(status(page)).toHaveText('Saved');
}

/** Pin the camera for a canvas before the page loads (cameras live in localStorage, never in the file). */
async function presetCamera(page: Page, slug: string, camera: { x: number; y: number; scale: number }) {
  await page.addInitScript(
    ({ slug, camera }) => {
      localStorage.setItem(`cabinet.canvas.camera.${slug}`, JSON.stringify(camera));
      localStorage.setItem('cabinet.canvas.camera.#index', JSON.stringify([slug]));
    },
    { slug, camera },
  );
}

/** The plane's camera, read from its transform. */
async function cameraOf(page: Page) {
  return page.getByTestId('canvas-plane').evaluate((el) => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(el.style.transform)!;
    const r = el.parentElement!.getBoundingClientRect();
    return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]), left: r.left, top: r.top };
  });
}

async function dragBy(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

async function centreOf(l: Locator) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

/** Drag a drawer row (HTML drag and drop in Chromium) to a client point. */
async function dragRow(page: Page, from: Locator, x: number, y: number) {
  // The list updates a moment after the filter changes (debounced, and the old rows stay until the
  // new ones arrive): measure the row only once it is settled, or it moves away from the pointer.
  await expect(page.getByRole('listbox', { name: 'Library items' })).not.toHaveAttribute('aria-busy', 'true');
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x - 20, y - 20, { steps: 12 });
  await page.mouse.move(x, y, { steps: 4 });
  await expect(page.getByTestId('canvas-drop-preview')).toBeVisible();
  await page.mouse.up();
}

/** Every node on screen sits exactly where the file on disk says, through the camera. */
async function expectScreenMatchesFile(page: Page, slug: string) {
  const doc = file(slug);
  const cam = await cameraOf(page);
  for (const n of doc.nodes) {
    const b = (await card(page, n.id).boundingBox())!;
    expect.soft(Math.abs(b.x - (cam.left + cam.x + n.x * cam.scale)), `${n.id} x`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(b.y - (cam.top + cam.y + n.y * cam.scale)), `${n.id} y`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(b.width - n.width * cam.scale), `${n.id} width`).toBeLessThanOrEqual(1);
  }
  await expect(page.locator('[data-edge-id]')).toHaveCount(doc.edges.length);
  for (const e of doc.edges) {
    await expect(page.locator(`[data-edge-id="${e.id}"]`)).toHaveCount(1);
    if (e.label) await expect(page.locator(`[data-edge-id="${e.id}"] .cv-edge-label text`)).toHaveText(e.label);
  }
}

// ---------------------------------------------------------------------------------------------
// Real screenshots for the README (14 to 16), from the synthetic sample library.

test('screenshots: the canvas, the library drawer and the list, from the sample library', async ({ page }) => {
  // Two more canvases so the sidebar and the list look lived in.
  await api('/api/canvases', 'POST', {
    name: 'Listening room',
    doc: {
      nodes: [
        { id: 'a', type: 'file', file: 'sources/listening-bar-counter.md', x: 0, y: 0, width: 240, height: 232 },
        { id: 'b', type: 'file', file: 'sources/how-a-record-is-cut.md', x: 300, y: 0, width: 250, height: 150 },
        { id: 'c', type: 'file', file: 'notes/vinyl-care.md', x: 620, y: 140, width: 250, height: 136 },
        { id: 'd', type: 'file', file: 'sources/record-fair-notes.md', x: 120, y: 320, width: 250, height: 136 },
      ],
      edges: [
        { id: 'e1', fromNode: 'a', toNode: 'b', label: 'Example of' },
        { id: 'e2', fromNode: 'b', toNode: 'c', label: 'Supports' },
        { id: 'e3', fromNode: 'd', toNode: 'a', label: 'Related to' },
      ],
    },
  });
  await api('/api/canvases', 'POST', {
    name: 'Bread notes',
    doc: {
      nodes: [
        { id: 'a', type: 'file', file: 'notes/sourdough-log.md', x: 0, y: 0, width: 250, height: 136 },
        { id: 'b', type: 'file', file: 'sources/sourdough-hydration.md', x: 320, y: 60, width: 250, height: 130 },
        { id: 'c', type: 'file', file: 'sources/open-crumb-photo.md', x: 140, y: 240, width: 240, height: 232 },
      ],
      edges: [
        { id: 'e1', fromNode: 'a', toNode: 'b', label: 'Uses' },
        { id: 'e2', fromNode: 'b', toNode: 'c', label: 'Leads to' },
      ],
    },
  });
  // Edited times: Main just now, the others days ago (the list sorts by file time).
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  utimesSync(canvasFile('main'), new Date(), new Date());
  utimesSync(canvasFile('listening-room'), ago(3), ago(3));
  utimesSync(canvasFile('bread-notes'), ago(8), ago(8));
  expect(file('main')).toEqual(sampleCanvas()); // the sample library's own canvas

  await page.setViewportSize({ width: 1440, height: 900 });
  await presetCamera(page, 'main', { x: 64, y: 84, scale: 0.85 });
  await open(page);
  await expect(card(page, 'n-lamp').locator('.cv-cover img')).toHaveJSProperty('complete', true);
  await card(page, 'n-rooms').click();
  await expect(page.getByRole('toolbar', { name: 'Selection' })).toBeVisible();
  await page.mouse.move(1300, 860); // the pointer off every card
  await shot(page, '14-canvas.png', { keepStatus: true }); // keep "Saved" in the name chip

  // The drawer, open over the canvas, mid-drag.
  await page.keyboard.press('Escape');
  await page.getByTestId('canvas-library-button').click();
  await expect(row(page, 'Add Vinyl care')).toBeVisible();
  await drawerSettled(page);
  const source = row(page, 'Add Listening bar counter');
  const b = (await source.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(380, 660, { steps: 12 });
  await page.mouse.move(400, 672, { steps: 4 });
  await expect(page.getByTestId('canvas-drop-preview')).toContainText('Release to place here');
  await shot(page, '15-canvas-library.png', { keepStatus: true });
  await page.mouse.move(1300, 400, { steps: 6 }); // back over the drawer: dropping there adds nothing
  await page.mouse.up();
  await expect(page.getByTestId('canvas-drop-preview')).toHaveCount(0);
  expect(file('main').nodes).toHaveLength(7);
  await page.getByTestId('canvas-library-button').click();

  await page.goto(srv.url + '/canvases');
  await expect(page.getByTestId('canvas-list').locator('[data-canvas]')).toHaveCount(3);
  await expect(page.getByTestId('canvas-list').locator('[data-canvas]').first()).toHaveAttribute('data-canvas', 'main');
  await page.mouse.move(1300, 860);
  await shot(page, '16-canvases-list.png');
});

// ---------------------------------------------------------------------------------------------
// 1. Create and persist, end to end.

test('journey: create a canvas, add three items from the drawer, move, connect and label, reload: the file matches the screen', async ({ page }) => {
  await page.goto(srv.url + '/canvases');
  await page.getByTestId('new-canvas').click();
  const dialog = page.getByTestId('canvas-dialog');
  await dialog.getByLabel('Name').fill('Reading corner plan');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(srv.url + '/canvases/reading-corner-plan');
  await expect(page.getByTestId('canvas-empty')).toBeVisible();
  await expect(status(page)).toHaveText('Saved');

  // L opens the drawer; filter and drag one item to a chosen point.
  await region(page, 'Reading corner plan').focus();
  await page.keyboard.press('l');
  const filter = page.getByRole('combobox', { name: 'Filter library' });
  await expect(filter).toBeFocused();
  await filter.fill('vinyl care');
  await expect(row(page, 'Add Vinyl care')).toBeVisible();
  await drawerSettled(page);
  const vp = (await region(page, 'Reading corner plan').boundingBox())!;
  await dragRow(page, row(page, 'Add Vinyl care'), vp.x + 220, vp.y + 260);
  await expect.poll(() => file('reading-corner-plan').nodes.length).toBe(1);
  await expect(page.getByTestId('canvas-empty')).toHaveCount(0);

  // Click adds at the centre of what is visible; a second drag adds a third.
  await filter.fill('');
  await row(page, 'Add Sourdough log').click();
  await expect.poll(() => file('reading-corner-plan').nodes.length).toBe(2);
  await filter.fill('primer');
  await dragRow(page, row(page, 'Add A primer on small-room acoustics'), vp.x + 260, vp.y + vp.height - 220);
  await expect.poll(() => file('reading-corner-plan').nodes.length).toBe(3);
  await page.getByTestId('canvas-library-button').click();
  await expect(drawer(page)).toBeHidden();

  const byFile = (path: string) => file('reading-corner-plan').nodes.find((n) => n.type === 'file' && n.file === path)!;
  const vinyl = byFile('notes/vinyl-care.md');
  const sourdough = byFile('notes/sourdough-log.md');
  const primer = byFile('sources/room-acoustics-primer.md');

  // Move one card: it snaps to the 8px grid.
  const c = await centreOf(card(page, vinyl.id));
  await dragBy(page, c.x, c.y, 45, 27);
  await expect.poll(() => byFile('notes/vinyl-care.md').x).not.toBe(vinyl.x);
  const moved = byFile('notes/vinyl-care.md');
  expect([Math.abs(moved.x % 8), Math.abs(moved.y % 8)]).toEqual([0, 0]);

  // Connect vinyl → primer from a dot, and name the arrow.
  await page.mouse.move(c.x + 45, c.y + 27);
  const dot = page.locator(`[data-dot-node="${vinyl.id}"][data-side="bottom"]`);
  await expect(dot).toBeVisible();
  const from = await centreOf(dot);
  const to = await centreOf(card(page, primer.id));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  const input = page.getByTestId('arrow-label-input');
  await expect(input).toBeFocused();
  await input.fill('Supports');
  await page.keyboard.press('Enter');
  await expect.poll(() => file('reading-corner-plan').edges.map((e) => [e.fromNode, e.toNode, e.label])).toEqual([[vinyl.id, primer.id, 'Supports']]);
  await expect(status(page)).toHaveText('Saved');

  // Reload: everything is where it was, and the screen is the file.
  const before = readFileSync(canvasFile('reading-corner-plan'), 'utf8');
  await page.reload();
  await expect(card(page, sourdough.id)).toContainText('Sourdough log');
  await expect(card(page, vinyl.id)).toContainText('Vinyl care');
  await expect(card(page, primer.id)).toContainText('A primer on small-room acoustics');
  await expectScreenMatchesFile(page, 'reading-corner-plan');
  expect(readFileSync(canvasFile('reading-corner-plan'), 'utf8')).toBe(before); // opening never rewrites it
  // The list counts it.
  await page.goto(srv.url + '/canvases');
  await expect(page.getByTestId('canvas-list').locator('[data-canvas="reading-corner-plan"]')).toContainText('3 items, 1 arrow');
});

// ---------------------------------------------------------------------------------------------
// 6. External edits written to the `.canvas` file on disk (another editor, Obsidian, git).

/** Write a canvas the way another tool would: straight to disk, bypassing the server. */
function writeOnDisk(slug: string, doc: CanvasDocument) {
  writeFileSync(canvasFile(slug), serializeCanvas(doc));
}

test('external edit on disk: the open page follows it while there are no unsaved edits', async ({ page }) => {
  await putCanvas('main', sampleCanvas());
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const theirs = sampleCanvas();
  theirs.nodes.find((n) => n.id === 'n-primer')!.x = 400;
  theirs.edges = theirs.edges.filter((e) => e.id !== 'e-derives');
  writeOnDisk('main', theirs);
  await expect(card(page, 'n-primer')).toHaveCSS('left', '400px');
  await expect(page.locator('[data-edge-id="e-derives"]')).toHaveCount(0);
  await expect(status(page)).toHaveText('Saved');
  expect(file()).toEqual(theirs); // nothing written back
});

for (const choice of ['Keep mine', 'Use theirs', 'Save mine as a copy'] as const) {
  test(`external edit on disk while unsaved: the conflict dialog, ${choice}`, async ({ page }) => {
    await putCanvas('main', sampleCanvas());
    await open(page);
    // Hold our saves so the edit on disk lands while ours is unsaved.
    await page.route('**/api/canvases/main', (route) => (route.request().method() === 'PUT' ? route.abort('failed') : route.continue()));
    await card(page, 'n-rooms').click();
    await page.keyboard.press('ArrowRight'); // mine: n-rooms x 728
    await expect(status(page)).toHaveText('Couldn’t save. Retry');
    const theirs = sampleCanvas();
    theirs.nodes.find((n) => n.id === 'n-primer')!.x = 400; // theirs: n-primer x 400
    writeOnDisk('main', theirs);
    const dialog = page.getByTestId('conflict-dialog');
    await expect(dialog).toBeVisible();
    await page.unroute('**/api/canvases/main');
    await dialog.getByRole('button', { name: choice }).click();
    await expect(dialog).toBeHidden();
    await expect(status(page)).toHaveText('Saved');
    if (choice === 'Keep mine') {
      await expect.poll(() => [nodeIn('n-rooms')!.x, nodeIn('n-primer')!.x]).toEqual([728, 752]);
      await expect(card(page, 'n-primer')).toHaveCSS('left', '752px');
    } else {
      expect([nodeIn('n-rooms')!.x, nodeIn('n-primer')!.x]).toEqual([712, 400]);
      await expect(card(page, 'n-rooms')).toHaveCSS('left', '712px');
      await expect(card(page, 'n-primer')).toHaveCSS('left', '400px');
    }
    if (choice === 'Save mine as a copy') {
      const list: Array<{ slug: string; name: string }> = (await api('/api/canvases')).canvases;
      const copy = list.find((c) => c.name === 'Main copy')!;
      expect(copy).toBeTruthy();
      expect(nodeIn('n-rooms', copy.slug)!.x).toBe(728);
      expect(nodeIn('n-primer', copy.slug)!.x).toBe(752);
      await api(`/api/canvases/${copy.slug}`, 'DELETE');
    }
  });
}

// ---------------------------------------------------------------------------------------------
// 7. An item renamed and deleted in the library.

test('an item renamed in the library keeps its card working; a deleted one shows the Missing state', async ({ page }) => {
  // Its own canvas and items, so the other tests keep the sample library intact.
  await api('/api/canvases', 'POST', {
    name: 'Renames',
    doc: {
      nodes: [
        { id: 'r-single', type: 'file', file: 'sources/single-tasking.md', x: 0, y: 0, width: 250, height: 150 },
        { id: 'r-wabi', type: 'file', file: 'sources/wabi-sabi-small-spaces.md', x: 360, y: 0, width: 250, height: 150 },
        { id: 'r-note', type: 'text', text: 'See [[single-tasking]]', x: 0, y: 240, width: 250, height: 80 },
      ],
      edges: [{ id: 'r-e', fromNode: 'r-single', toNode: 'r-wabi', label: 'Related to' }],
    },
  });
  await open(page, 'renames');
  await expect(card(page, 'r-note').locator('a')).toHaveText('The case for single-tasking');
  const single = await api('/api/resolve?ref=single-tasking');
  await api(`/api/items/${single.id}/rename`, 'POST', { name: 'One thing at a time' });
  await api(`/api/items/${single.id}`, 'PUT', { frontmatter: { title: 'One thing at a time' } });
  // The canvas file follows the new path, and the open card shows the new title.
  await expect.poll(() => (nodeIn('r-single', 'renames') as { file?: string }).file).toBe('sources/one-thing-at-a-time.md');
  await expect(card(page, 'r-single').locator('.cv-title')).toHaveText('One thing at a time');
  await expect(card(page, 'r-single')).toHaveAttribute('aria-label', 'Open One thing at a time');
  await expect(page.locator('[data-edge-id="r-e"]')).toHaveCount(1);
  await expect(card(page, 'r-note').locator('a')).toHaveText('One thing at a time');
  await card(page, 'r-single').dblclick();
  await expectOpened(page, 'One thing at a time');
  await page.goBack();
  await expect(card(page, 'r-single')).toBeVisible();

  // Delete the other item: its card stays, with its arrow, in the Missing state.
  const wabi = await api('/api/resolve?ref=wabi-sabi-small-spaces');
  await api(`/api/items/${wabi.id}`, 'DELETE');
  const missing = card(page, 'r-wabi');
  await expect(missing).toHaveAttribute('data-missing', 'true');
  await expect(missing).toContainText('Missing item');
  await expect(missing).toContainText('sources/wabi-sabi-small-spaces.md');
  await expect(missing).toContainText('This item is no longer in your library.');
  await expect(missing).toHaveAttribute('aria-label', 'Missing item wabi-sabi-small-spaces.md');
  await expect(page.locator('[data-edge-id="r-e"]')).toHaveCount(1);
  expect(nodeIn('r-wabi', 'renames')).toBeTruthy(); // the file keeps the node
  await missing.click();
  await expect(page.locator('[data-action="open"]')).toHaveCount(0);
  await expect(page.locator('[data-action="remove"]')).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// 9. Keyboard only.

test('keyboard only: create a canvas, place two cards, connect and label them', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(page.getByTestId('sidebar')).toBeVisible();
  // ⌘K, "New canvas", Enter; type a name, Enter.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog').locator('input').first()).toBeFocused();
  await page.keyboard.type('New canvas');
  const chosen = page.getByRole('option', { selected: true });
  await expect(page.getByRole('option', { name: 'New canvas', exact: true })).toBeVisible();
  for (let i = 0; i < 10 && (await chosen.textContent())?.trim() !== 'New canvas'; i++) await page.keyboard.press('ArrowDown');
  await expect(chosen).toHaveText('New canvas');
  await page.keyboard.press('Enter');
  const name = page.getByTestId('canvas-dialog').getByLabel('Name');
  await expect(name).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('By keyboard');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/canvases/by-keyboard');
  await expect(page.getByTestId('canvas-empty')).toBeVisible();

  // L opens the drawer with focus in the filter; Enter adds the active row at the centre.
  await page.keyboard.press('l');
  const filter = page.getByRole('combobox', { name: 'Filter library' });
  await expect(filter).toBeFocused();
  await page.keyboard.type('vinyl care');
  await expect(drawer(page).getByRole('option').first()).toHaveAccessibleName('Add Vinyl care');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => file('by-keyboard').nodes.length).toBe(1);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('useful or beautiful');
  await expect(drawer(page).getByRole('option').first()).toHaveAccessibleName('Add Useful or beautiful');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => file('by-keyboard').nodes.length).toBe(2);
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();
  await expect(page.getByTestId('canvas-library-button')).toBeFocused();

  // Shift+Tab from the Library button goes back through the toolbar and the name chip to the
  // cards; focusing one selects it.
  const [vinyl, quote] = file('by-keyboard').nodes;
  let reached = false;
  for (let i = 0; i < 20 && !reached; i++) {
    await page.keyboard.press('Shift+Tab');
    reached = await page.evaluate(() => !!document.activeElement?.closest('[data-node-id]'));
  }
  expect(reached).toBe(true);
  const focused = await page.evaluate(() => document.activeElement!.closest('[data-node-id]')!.getAttribute('data-node-id'));
  const other = focused === vinyl.id ? quote.id : vinyl.id;
  await expect(card(page, focused!)).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, focused!)).toHaveAttribute('aria-roledescription', 'card');

  // C picks the nearest card, Enter connects, the label field takes the name.
  await page.keyboard.press('c');
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', other);
  await page.keyboard.press('Enter');
  const input = page.getByTestId('arrow-label-input');
  await expect(input).toBeFocused();
  await page.keyboard.type('Reminds me of');
  await page.keyboard.press('Enter');
  await expect.poll(() => file('by-keyboard').edges.map((e) => [e.fromNode, e.toNode, e.label])).toEqual([[focused, other, 'Reminds me of']]);
  // The card tells a screen reader about its arrow.
  await expect(card(page, focused!)).toHaveAccessibleDescription(/^Arrow: Reminds me of to (Vinyl care|Useful or beautiful)\. Arrow keys move/);
  await expect(card(page, other)).toHaveAccessibleDescription(/^Arrow: Reminds me of from /);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
});

// ---------------------------------------------------------------------------------------------
// 10. Phone.

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('390×844: open, pan with a finger, pinch to zoom, add from the bottom sheet', async ({ page }) => {
    await putCanvas('main', sampleCanvas());
    await open(page);
    const vp = page.locator('[data-canvas-viewport]');
    // The tools at the bottom, with the library among them, and zoom above them.
    const toolbar = (await page.getByRole('toolbar', { name: 'Canvas tools' }).boundingBox())!;
    const zoom = (await page.getByRole('group', { name: 'Zoom' }).boundingBox())!;
    const library = (await page.getByTestId('canvas-library-button').boundingBox())!;
    const tabbar = (await page.getByTestId('tabbar').boundingBox())!;
    expect(zoom.y + zoom.height).toBeLessThan(toolbar.y);
    expect(toolbar.y + toolbar.height).toBeLessThan(tabbar.y);
    expect(toolbar.x).toBeGreaterThanOrEqual(0);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(390);
    expect(library.y).toBeGreaterThanOrEqual(toolbar.y);
    expect(library.y + library.height).toBeLessThanOrEqual(toolbar.y + toolbar.height);

    const fire = (type: string, id: number, x: number, y: number) =>
      vp.dispatchEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true });
    // One finger on empty canvas pans.
    const before = await cameraOf(page);
    await fire('pointerdown', 1, 200, 640);
    await fire('pointermove', 1, 180, 610);
    await fire('pointermove', 1, 150, 560);
    await fire('pointerup', 1, 150, 560);
    await expect.poll(async () => (await cameraOf(page)).y).toBeLessThan(before.y - 60);
    expect(await page.locator('.cv-marquee').count()).toBe(0);
    expect(await page.locator('[data-node-id][aria-pressed="true"]').count()).toBe(0);

    // Two fingers pinch: the distance doubles, so does the zoom.
    const s0 = (await cameraOf(page)).scale;
    await fire('pointerdown', 1, 140, 600);
    await fire('pointerdown', 2, 240, 600);
    await fire('pointermove', 2, 340, 600);
    await fire('pointerup', 2, 340, 600);
    await fire('pointerup', 1, 140, 600);
    await expect.poll(async () => (await cameraOf(page)).scale / s0).toBeCloseTo(2, 1);

    // Add from the sheet: it lands in the visible part above the sheet.
    await page.getByTestId('canvas-library-button').tap();
    await expect(drawer(page)).toBeVisible();
    await expect(row(page, 'Add Vinyl care')).toBeVisible();
    // The sheet rises from the bottom of the canvas, which ends at the app's tab bar.
    const bottom = Math.round(844 - (await page.getByTestId('tabbar').boundingBox())!.height);
    await expect.poll(async () => Math.round((await drawer(page).boundingBox())!.y + (await drawer(page).boundingBox())!.height)).toBe(bottom);
    const sheet = (await drawer(page).boundingBox())!;
    await row(page, 'Add Vinyl care').tap();
    await expect.poll(() => file().nodes.filter((n) => n.type === 'file' && n.file === 'notes/vinyl-care.md').length).toBe(1);
    const added = file().nodes.find((n) => n.type === 'file' && n.file === 'notes/vinyl-care.md')!;
    const b = (await card(page, added.id).boundingBox())!;
    expect(b.y + b.height / 2).toBeLessThan(sheet.y);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(scroll).toBeLessThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------------------------
// The drag image: the real card, rendered off-screen at the canvas zoom, then handed to the
// browser as the drag image. The OS snapshot itself cannot be captured headless, so check the
// element it is taken from, as it is at dragstart.

// The Mac app's View menu runs exactly this script (apps/mac/Cabinet/WebController.swift,
// `zoom(by:)`) and zooms the whole page only when the dispatch was not cancelled. The Mac app
// itself is not run here; this checks the page's half of that contract.
const macZoom = (page: Page, command: 'in' | 'out' | 'reset') =>
  page.evaluate((c) => window.dispatchEvent(new CustomEvent('cabinet:board-zoom', { detail: c, cancelable: true })), command);

test('Mac View menu zoom: the canvas zooms itself and cancels the event; other pages leave it to the app', async ({ page }) => {
  await open(page);
  const level = page.getByTestId('zoom-level');
  await page.keyboard.press('ControlOrMeta+0');
  await expect(level).toHaveText('100%');
  expect(await macZoom(page, 'in')).toBe(false); // cancelled: the window keeps its page zoom
  await expect(level).toHaveText('125%');
  expect(await macZoom(page, 'out')).toBe(false);
  expect(await macZoom(page, 'out')).toBe(false);
  await expect(level).toHaveText('75%');
  expect(await macZoom(page, 'reset')).toBe(false);
  await expect(level).toHaveText('100%');
  expect(await page.evaluate(() => document.documentElement.style.zoom || '1')).toBe('1');

  // Anywhere without a board the event is not handled, so the app zooms the page as before.
  await page.goto(srv.url + '/');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  expect(await macZoom(page, 'in')).toBe(true);
  expect(await macZoom(page, 'reset')).toBe(true);
});

test('the drag image is the real card, complete at dragstart', async ({ page }) => {
  await putCanvas('main', sampleCanvas());
  await open(page);
  await page.getByTestId('canvas-library-button').click();
  await expect(row(page, 'Add Listening bar counter')).toBeVisible();
  await drawerSettled(page);
  // Record the drag image element as the browser sees it when the drag starts.
  await page.evaluate(() => {
    const w = window as unknown as { __ghost?: { title: string; images: number; loaded: number; width: number; height: number } };
    document.addEventListener(
      'dragstart',
      () => {
        const g = document.querySelector<HTMLElement>('.cv-lib-ghost');
        const imgs = [...(g?.querySelectorAll('img') ?? [])];
        w.__ghost = g
          ? { title: g.querySelector('.cv-title')?.textContent ?? '', images: imgs.length, loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length, width: g.offsetWidth, height: g.offsetHeight }
          : undefined;
      },
      { capture: true, once: true },
    );
  });
  const source = row(page, 'Add Listening bar counter');
  const b = (await source.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height / 2);
  // Hovering renders the ghost off-screen; its picture loads before a person can start dragging.
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.cv-lib-ghost img')].filter((i) => i.complete && i.naturalWidth > 0).length))
    .toBe(1);
  await page.mouse.down();
  await page.mouse.move(600, 500, { steps: 10 });
  await expect(page.getByTestId('canvas-drop-preview')).toBeVisible();
  const ghost = await page.evaluate(() => (window as unknown as { __ghost?: { title: string; images: number; loaded: number; width: number; height: number } }).__ghost);
  expect(ghost).toBeTruthy();
  expect(ghost!.title).toBe('Listening bar counter');
  expect(ghost!.images).toBe(1);
  expect(ghost!.loaded).toBe(1); // the picture is in the drag image, not a blank box
  // Bring the off-screen render forward and keep a picture of it with the test results.
  const el = page.locator('.cv-lib-ghost');
  await el.evaluate((g) => {
    g.style.zIndex = '1000';
    g.style.left = '600px';
    g.style.top = '200px';
  });
  const png = await el.screenshot({ path: test.info().outputPath('drag-image.png') });
  await test.info().attach('drag image', { body: png, contentType: 'image/png' });
  await page.mouse.move(1300, 400, { steps: 4 });
  await page.mouse.up();
});

// ---------------------------------------------------------------------------------------------
// Accessibility: names for screen readers, contrast against WCAG AA, reduced motion.

test('screen-reader names on the list, the canvas region, a card, the toolbar and the drawer', async ({ page }) => {
  await putCanvas('main', sampleCanvas());
  await page.goto(srv.url + '/canvases');
  const list = page.getByRole('list', { name: 'Canvases' });
  await expect(list).toBeVisible();
  await expect(list.getByRole('link', { name: /^Main\b/ })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Main: more' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New canvas' }).first()).toBeVisible();

  await open(page);
  const canvas = region(page, 'Main');
  await expect(canvas).toHaveAccessibleDescription(/Arrow keys move the selected card\. Enter opens it\..*This canvas has 7 cards and 4 arrows\./);
  const rooms = page.getByRole('button', { name: 'Open Japanese listening rooms' });
  await expect(rooms).toHaveAttribute('aria-roledescription', 'card');
  await expect(rooms).toHaveAccessibleDescription(/^Arrow: Supports to Choosing bulb colour temperature\. Arrow keys move/);
  await expect(page.getByRole('button', { name: 'Group Lighting' })).toHaveAccessibleDescription(/^Arrow: Informs from What makes a room calm\./);
  await expect(page.getByRole('button', { name: 'Free text: Quiet, or just calm?' })).toBeVisible();

  const tools = page.getByRole('toolbar', { name: 'Canvas tools' });
  for (const name of ['Select', 'Pan', 'Text card', 'Free text', 'Group', 'Tidy up', 'Ask']) await expect(tools.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(tools.getByRole('button')).toHaveCount(8);
  for (const b of await tools.getByRole('button').all()) await expect(b).toHaveAttribute('aria-keyshortcuts', /.+/);
  const zoom = page.getByRole('group', { name: 'Zoom' });
  for (const name of ['Zoom out', 'Zoom in', 'Zoom to fit']) await expect(zoom.getByRole('button', { name })).toBeVisible();
  await expect(zoom.getByRole('button', { name: /^Zoom level \d+%$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /canvas menu/ })).toBeVisible();

  await rooms.click();
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await expect(bar.getByRole('button')).toHaveText(['Open', 'Beside', 'Connect', 'Colour', 'Remove']);

  await page.keyboard.press('Escape');
  await page.getByTestId('canvas-library-button').click();
  const lib = page.getByRole('complementary', { name: 'Library' });
  await expect(lib).toBeVisible();
  await expect(lib.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(lib.getByRole('combobox', { name: 'Filter library' })).toHaveAttribute('aria-controls', /.+/);
  await expect(lib.getByRole('group', { name: 'Show' }).getByRole('button')).toHaveText(['Everything', /Inbox/, 'Notes', 'Sources']);
  const options = lib.getByRole('listbox', { name: 'Library items' });
  await expect(options.getByRole('option', { name: 'Add Vinyl care' })).toBeVisible();
  await expect(options.getByRole('option', { name: 'Show Japanese listening rooms on the canvas' })).toBeVisible();
  await expect(lib.getByRole('button', { name: 'Close library' })).toBeVisible();
});

/** WCAG contrast of an element's text against the colour behind it (walking up to an opaque background). */
async function contrastOf(l: Locator, property: 'color' | 'fill' = 'color') {
  return l.evaluate((el, prop) => {
    const parse = (c: string) => {
      const m = c.match(/[\d.]+/g)!.map(Number);
      // `color-mix()` computes to `color(srgb r g b / a)` with channels from 0 to 1.
      const k = c.startsWith('color(') ? 255 : 1;
      return { r: m[0] * k, g: m[1] * k, b: m[2] * k, a: m[3] ?? 1 };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const style = getComputedStyle(el);
    const fg = parse(prop === 'fill' ? style.fill : style.color);
    let bgEl: Element | null = el;
    let bg = { r: 255, g: 255, b: 255, a: 0 };
    while (bgEl) {
      const s = getComputedStyle(bgEl);
      const c = parse(bgEl instanceof SVGElement && bgEl.tagName === 'g' ? (bgEl.querySelector('rect') ? getComputedStyle(bgEl.querySelector('rect')!).fill : s.backgroundColor) : s.backgroundColor);
      if (c.a > 0.9) {
        bg = c;
        break;
      }
      bgEl = bgEl.parentElement;
    }
    let opacity = 1;
    for (let e: Element | null = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    const a = fg.a * opacity;
    const mixed = { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a) };
    const [x, y] = [lum(mixed), lum(bg)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }, property);
}

for (const theme of ['light', 'dark'] as const) {
  test(`contrast against WCAG AA (${theme}): arrow labels, dimmed "On canvas" rows, coloured text, the dot grid`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const doc = sampleCanvas();
    // A coloured group name and free text, as well as plain ones.
    doc.nodes.find((n) => n.id === 'g-lighting')!.color = '3';
    doc.nodes.find((n) => n.id === 't-question')!.color = '6';
    await putCanvas('main', doc);
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const report: Record<string, number> = {};
    report['arrow label'] = await contrastOf(page.locator('[data-edge-id="e-supports"] .cv-edge-label text'), 'fill');
    report['group name (yellow)'] = await contrastOf(card(page, 'g-lighting').locator('.cv-group-label'));
    report['free text (purple)'] = await contrastOf(card(page, 't-question').locator('.cv-md'));
    report['card context line'] = await contrastOf(card(page, 'n-rooms').locator('.cv-why'));
    report['card kicker'] = await contrastOf(card(page, 'n-rooms').locator('.cv-kicker'));
    report['save status'] = await contrastOf(status(page));
    await page.getByTestId('canvas-library-button').click();
    const placed = row(page, 'Show Japanese listening rooms on the canvas');
    await expect(placed).toBeVisible();
    report['"On canvas" row title'] = await contrastOf(placed.locator('.cv-lib-name'));
    report['"On canvas" label'] = await contrastOf(placed.locator('.cv-lib-on'));
    report['"On canvas" row meta'] = await contrastOf(placed.locator('.cv-lib-meta'));
    for (const [what, ratio] of Object.entries(report)) {
      test.info().annotations.push({ type: `contrast ${theme}: ${what}`, description: `${ratio.toFixed(2)}:1` });
      expect.soft(ratio, what).toBeGreaterThanOrEqual(4.5);
    }
    // The dot grid is decorative texture, not information (WCAG 1.4.11 does not apply); record it.
    const dot = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return [s.getPropertyValue('--color-canvas-dot').trim(), s.getPropertyValue('--color-paper').trim()];
    });
    test.info().annotations.push({ type: `dot grid ${theme}`, description: `${dot[0]} on ${dot[1]}` });
  });
}

test('reduced motion: the drawer does not slide and a dragged card does not tilt', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await putCanvas('main', sampleCanvas());
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const d = drawer(page);
  // No slide: every transition on the drawer is effectively instant.
  expect(await d.evaluate((el) => getComputedStyle(el).transitionDuration.split(',').every((t) => parseFloat(t) < 0.001))).toBe(true);
  await page.getByTestId('canvas-library-button').click();
  await expect(d).toBeVisible();
  const area = (await page.getByTestId('canvas').boundingBox())!;
  expect(Math.round((await d.boundingBox())!.x)).toBe(Math.round(area.x + area.width) - 330); // already in place: no slide
  await page.getByTestId('canvas-library-button').click();
  await expect(d).toBeHidden();
  // Lifted while dragging, but not rotated.
  const c = await centreOf(card(page, 'n-rooms'));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 30, c.y + 20, { steps: 4 });
  await expect(page.locator('[data-node-id="n-rooms"][data-moving]')).toHaveCount(1);
  expect(await card(page, 'n-rooms').evaluate((el) => getComputedStyle(el).rotate)).toBe('none');
  await page.mouse.up();
  // With motion allowed, the same drag tilts the card slightly.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const c2 = await centreOf(card(page, 'n-rooms'));
  await page.mouse.move(c2.x, c2.y);
  await page.mouse.down();
  await page.mouse.move(c2.x + 30, c2.y + 20, { steps: 4 });
  await expect(page.locator('[data-node-id="n-rooms"][data-moving]')).toHaveCount(1);
  expect(await card(page, 'n-rooms').evaluate((el) => getComputedStyle(el).rotate)).toBe('-1.2deg');
  await page.mouse.up();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Motion tokens are zero.
  const motion = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--motion-move').trim());
  expect(['0ms', '0s']).toContain(motion);
});
