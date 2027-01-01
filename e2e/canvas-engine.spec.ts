// Issue #33: pan, zoom, selection, move, resize, undo, autosave, conflicts and paste on the canvas.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasNode } from '../packages/core/src/canvas.ts';
import { expectOpened, largeCanvas, mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, pasteText, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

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

const file = (slug = 'main'): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', `${slug}.canvas`), 'utf8'));
const nodeIn = (id: string, slug = 'main'): CanvasNode | undefined => file(slug).nodes.find((n) => n.id === id);
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const status = (page: Page) => page.getByTestId('save-status');
const scale = async (page: Page) => Number((await page.getByTestId('zoom-level').textContent())!.replace('%', '')) / 100;

async function open(page: Page, slug = 'main') {
  await page.goto(`${srv.url}/canvases/${slug}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
}

async function dragBy(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

async function centre(page: Page, id: string) {
  const b = (await card(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

test('cards render from the file: titles from items, text, groups and arrows', async ({ page }) => {
  await open(page);
  await expect(card(page, 'n-rooms')).toHaveAttribute('aria-label', 'Open Japanese listening rooms');
  await expect(card(page, 'n-rooms')).toContainText('Japanese listening rooms');
  await expect(card(page, 't-question')).toContainText('Quiet, or just calm?');
  await expect(card(page, 'g-lighting')).toContainText('Lighting');
  await expect(page.locator('[data-edge-id]')).toHaveCount(4);
  await expect(page.locator('.cv-edge-label')).toContainText(['Supports', 'Related to', 'Informs', 'Derives from']);
  await expect(page.getByRole('region', { name: 'Canvas Main' })).toHaveAccessibleDescription(/Arrow keys move the selected card\. Enter opens it\./);
});

test('move snaps to the 8px grid, Alt moves freely, and undo / redo cover it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  const { x, y } = await centre(page, 'n-rooms');
  await dragBy(page, x, y, 37, 21);
  await expect(status(page)).toHaveText('Saving…');
  await expect(status(page)).toHaveText('Saved');
  await expect.poll(() => [nodeIn('n-rooms')!.x, nodeIn('n-rooms')!.y]).toEqual([752, 128]);
  await expect(page.getByTestId('canvas-announcer')).toHaveText('Moved 1 card');

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => nodeIn('n-rooms')!.x).toBe(712);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => nodeIn('n-rooms')!.x).toBe(752);

  const c = await centre(page, 'n-rooms');
  await page.keyboard.down('Alt');
  await dragBy(page, c.x, c.y, 13, 5);
  await page.keyboard.up('Alt');
  await expect.poll(() => [nodeIn('n-rooms')!.x, nodeIn('n-rooms')!.y]).toEqual([765, 133]);

  // Dragging a group moves the cards inside it.
  const label = (await page.locator('.cv-group-label').boundingBox())!;
  await dragBy(page, label.x + 20, label.y + 10, 40, 0);
  await expect.poll(() => [nodeIn('g-lighting')!.x, nodeIn('n-lamp')!.x, nodeIn('n-bulb')!.x]).toEqual([80, 112, 376]);
});

test('resize with the handles snaps and respects the minimum size; undo restores it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  await card(page, 'n-rooms').click();
  const handle = page.locator('[data-handle="se"]');
  const h = (await handle.boundingBox())!;
  await dragBy(page, h.x + h.width / 2, h.y + h.height / 2, 50, 30);
  await expect.poll(() => [nodeIn('n-rooms')!.width, nodeIn('n-rooms')!.height]).toEqual([312, 176]);
  const w = (await page.locator('[data-handle="w"]').boundingBox())!;
  // The middle of the side is the connection dot (#35), so grab the strip above it.
  await dragBy(page, w.x + w.width / 2, w.y + 16, 600, 0);
  await expect.poll(() => nodeIn('n-rooms')!.width).toBe(160);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => [nodeIn('n-rooms')!.width, nodeIn('n-rooms')!.height]).toEqual([264, 144]);
});

test('select, ⌘-click, marquee, select all, nudge, keyboard resize, delete and undo', async ({ page }) => {
  await open(page);
  await card(page, 'n-rooms').click();
  await expect(card(page, 'n-rooms')).toHaveAttribute('aria-pressed', 'true');
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await expect(bar.getByRole('button')).toHaveText(['Open', 'Beside', 'Connect', 'Colour', 'Remove']);
  await card(page, 'n-primer').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(2);
  await expect(bar.getByRole('button')).toHaveText(['Colour', 'Remove']);
  await card(page, 'n-primer').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(1);

  // ⇧-click does the same with what has no page of its own to open beside.
  await card(page, 't-question').click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(2);

  // Marquee from empty canvas around the two bottom cards.
  const calm = (await card(page, 'n-calm').boundingBox())!;
  const primer = (await card(page, 'n-primer').boundingBox())!;
  await dragBy(page, calm.x - 20, Math.min(calm.y, primer.y) - 20, primer.x + primer.width - calm.x + 40, Math.max(calm.y + calm.height, primer.y + primer.height) - Math.min(calm.y, primer.y) + 40);
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(2);
  await expect(card(page, 'n-calm')).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(0);

  await card(page, 'n-rooms').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => [nodeIn('n-rooms')!.x, nodeIn('n-rooms')!.y]).toEqual([728, 168]);
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => nodeIn('n-rooms')!.width).toBe(280);

  await card(page, 'n-calm').click();
  await page.keyboard.press('Delete');
  await expect(card(page, 'n-calm')).toHaveCount(0);
  await expect(page.getByTestId('canvas-announcer')).toContainText('Removed 1 card from the canvas. It stays in your library.');
  await expect.poll(() => file().edges.map((e) => e.id)).toEqual(['e-supports', 'e-related']);
  expect(readFileSync(join(lib.dir, 'notes', 'what-makes-a-room-calm.md'), 'utf8')).toContain('What makes a room calm'); // the item stays
  await page.keyboard.press('ControlOrMeta+z');
  await expect(card(page, 'n-calm')).toBeVisible();
  await expect.poll(() => file().edges.length).toBe(4);
});

test('duplicate, copy and paste, and new cards from the toolbar, all undoable', async ({ page }) => {
  await open(page);
  await card(page, 'n-rooms').click();
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => file().nodes.length).toBe(8);
  const copy = file().nodes.at(-1)!;
  expect([copy.type, copy.file, copy.x, copy.y]).toEqual(['file', 'sources/japanese-listening-rooms.md', 736, 128]);

  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => file().nodes.length).toBe(9);
  await expect(page.getByTestId('capture-sheet')).toHaveCount(0); // pasted cards, not a capture

  // N then click places a text card; the toolbar button by keyboard places one at the centre.
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await expect(page.getByRole('button', { name: 'Text card', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(1200, 820);
  await expect.poll(() => file().nodes.filter((n) => n.type === 'text' && !n.cabinetStyle).length).toBe(1);
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Free text', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => file().nodes.filter((n) => n.cabinetStyle === 'plain').length).toBe(2);
  // New text opens for typing (#34); Esc leaves it, empty, without another undo step.
  await expect(page.getByRole('textbox', { name: 'Free text' })).toBeFocused();
  await page.keyboard.press('Escape');

  for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => file().nodes.length).toBe(7);
});

test('Enter and double-click open the item; the camera comes back', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const transform = await page.getByTestId('canvas-plane').evaluate((el) => el.style.transform);
  await card(page, 'n-rooms').click();
  await page.keyboard.press('Enter');
  await expectOpened(page, 'Japanese listening rooms');
  await page.goBack();
  await expect(page.getByTestId('canvas-plane')).toHaveAttribute('style', new RegExp(transform.replace(/[().]/g, '\\$&')));
  await card(page, 'n-primer').dblclick();
  await expectOpened(page, 'A primer on small-room acoustics');
});

test('zoom buttons, menu, fit, keyboard and the Mac View menu; the camera survives a reload and never touches the file', async ({ page }) => {
  await open(page);
  const before = readFileSync(join(lib.dir, 'canvases', 'main.canvas'), 'utf8');
  const level = page.getByTestId('zoom-level');
  await page.keyboard.press('ControlOrMeta+0');
  await expect(level).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level).toHaveText('125%');
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(level).toHaveText('75%');
  await page.keyboard.press('ControlOrMeta+-');
  await expect(level).toHaveText('50%');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cabinet:board-zoom', { detail: 'in', cancelable: true })));
  await expect(level).toHaveText('75%');
  await level.click();
  await page.getByRole('menuitem', { name: '200%' }).click();
  await expect(level).toHaveText('200%');
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  expect(await scale(page)).toBeLessThanOrEqual(1);

  // Wheel pans; ⌘ wheel zooms; Space + drag pans; the Pan tool pans.
  const plane = page.getByTestId('canvas-plane');
  const t0 = await plane.evaluate((el) => el.style.transform);
  await page.mouse.move(1100, 820);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => plane.evaluate((el) => el.style.transform)).not.toBe(t0);
  const t1 = await plane.evaluate((el) => el.style.transform);
  await page.getByTestId('canvas').locator('[data-canvas-viewport]').focus();
  await page.keyboard.down(' ');
  await dragBy(page, 1100, 820, -80, -40);
  await page.keyboard.up(' ');
  await expect.poll(() => plane.evaluate((el) => el.style.transform)).not.toBe(t1);
  expect(await page.locator('[data-node-id][aria-pressed="true"]').count()).toBe(0); // panned, did not select
  await page.keyboard.press('h');
  const t2 = await plane.evaluate((el) => el.style.transform);
  await dragBy(page, 900, 500, 60, 60); // starts on a card: still pans
  await expect.poll(() => plane.evaluate((el) => el.style.transform)).not.toBe(t2);
  await page.keyboard.press('v');

  await level.click();
  await page.getByRole('menuitem', { name: '50%' }).click();
  const t3 = await plane.evaluate((el) => el.style.transform);
  await page.reload();
  await expect(level).toHaveText('50%');
  await expect(plane).toHaveAttribute('style', new RegExp(t3.replace(/[().]/g, '\\$&')));
  expect(readFileSync(join(lib.dir, 'canvases', 'main.canvas'), 'utf8')).toBe(before);
});

test('an empty canvas starts at 100% centred on the origin', async ({ page }) => {
  await api('/api/canvases', 'POST', { name: 'Blank' });
  await open(page, 'blank');
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  const vp = (await page.locator('[data-canvas-viewport]').boundingBox())!;
  await expect(page.getByTestId('canvas-plane')).toHaveAttribute('style', new RegExp(`translate\\(${vp.width / 2}px, ${vp.height / 2}px\\) scale\\(1\\)`));
});

test('autosave: three states, Retry, and a reload in the middle of a save', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  await page.route('**/api/canvases/main', (route) => (route.request().method() === 'PUT' ? route.abort('failed') : route.continue()));
  await card(page, 'n-rooms').click();
  await page.keyboard.press('ArrowRight');
  await expect(status(page)).toHaveText('Couldn’t save. Retry');
  expect(nodeIn('n-rooms')!.x).toBe(712);
  await expect(card(page, 'n-rooms')).toHaveCSS('left', '728px'); // kept locally
  await page.unroute('**/api/canvases/main');
  await status(page).getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveText('Saved');
  expect(nodeIn('n-rooms')!.x).toBe(728);

  // Reload before the 400 ms batch is sent: the edit is recovered and saved.
  await card(page, 'n-rooms').click();
  await page.keyboard.press('ArrowDown');
  await page.reload();
  await expect(card(page, 'n-rooms')).toHaveCSS('top', '120px');
  await expect.poll(() => nodeIn('n-rooms')!.y).toBe(120);
  await expect(status(page)).toHaveText('Saved');
});

test('an external edit while clean reloads the canvas', async ({ page }) => {
  await open(page);
  const current = await api('/api/canvases/main');
  const doc = mainCanvasDoc();
  doc.nodes.find((n) => n.id === 'n-primer')!.x = 400;
  await api('/api/canvases/main', 'PUT', { doc, baseHash: current.hash });
  await expect(card(page, 'n-primer')).toHaveCSS('left', '400px');
  await expect(status(page)).toHaveText('Saved');
});

for (const choice of ['Keep mine', 'Use theirs', 'Save mine as a copy'] as const) {
  test(`a concurrent external edit opens the conflict dialog: ${choice}`, async ({ page }) => {
    await open(page);
    // Hold our saves so the external edit lands while ours is unsaved.
    await page.route('**/api/canvases/main', (route) => (route.request().method() === 'PUT' ? route.abort('failed') : route.continue()));
    await card(page, 'n-rooms').click();
    await page.keyboard.press('ArrowRight'); // mine: n-rooms x 728
    await expect(status(page)).toHaveText('Couldn’t save. Retry');
    const current = await api('/api/canvases/main');
    const theirs = mainCanvasDoc();
    theirs.nodes.find((n) => n.id === 'n-primer')!.x = 400; // theirs: n-primer x 400
    await api('/api/canvases/main', 'PUT', { doc: theirs, baseHash: current.hash });
    const dialog = page.getByTestId('conflict-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button')).toHaveText(['Keep mine', 'Use theirs', 'Save mine as a copy']);
    await page.unroute('**/api/canvases/main');
    await dialog.getByRole('button', { name: choice }).click();
    await expect(dialog).toBeHidden();
    await expect(status(page)).toHaveText('Saved');
    if (choice === 'Keep mine') {
      await expect.poll(() => [nodeIn('n-rooms')!.x, nodeIn('n-primer')!.x]).toEqual([728, 752]);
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
      await api(`/api/canvases/${copy.slug}`, 'DELETE');
    }
  });
}

test('pasting a link on the canvas saves it to the inbox and places it where the pointer is', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const vp = (await page.locator('[data-canvas-viewport]').boundingBox())!;
  const at = { x: vp.x + vp.width - 200, y: vp.y + vp.height - 150 };
  await page.mouse.move(at.x, at.y);
  const world = await page.getByTestId('canvas-plane').evaluate((el, p) => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(el.style.transform)!;
    const r = el.parentElement!.getBoundingClientRect();
    return [(p.x - r.left - Number(m[1])) / Number(m[3]), (p.y - r.top - Number(m[2])) / Number(m[3])];
  }, at);
  await pasteText(page, 'https://example.com/canvas-paste-test');
  // Saved straight away (#34): no capture sheet for a link.
  await expect.poll(() => file().nodes.length).toBe(8);
  await expect(page.getByTestId('capture-sheet')).toHaveCount(0);
  const placed = file().nodes.at(-1)!;
  expect(placed.type).toBe('file');
  expect(Math.abs(placed.x + placed.width / 2 - world[0])).toBeLessThanOrEqual(8);
  expect(Math.abs(placed.y + placed.height / 2 - world[1])).toBeLessThanOrEqual(8);
  await expect(card(page, placed.id)).toBeVisible();
});

test('touch: one finger pans the empty canvas, two fingers pinch', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const plane = page.getByTestId('canvas-plane');
  const vp = page.locator('[data-canvas-viewport]');
  const t0 = await plane.evaluate((el) => el.style.transform);
  const fire = (type: string, id: number, x: number, y: number) =>
    vp.dispatchEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true });
  await fire('pointerdown', 1, 1300, 860);
  await fire('pointermove', 1, 1280, 840);
  await fire('pointermove', 1, 1250, 800);
  await fire('pointerup', 1, 1250, 800);
  await expect.poll(() => plane.evaluate((el) => el.style.transform)).not.toBe(t0);
  expect(await page.locator('.cv-marquee').count()).toBe(0);

  await fire('pointerdown', 1, 1100, 700);
  await fire('pointerdown', 2, 1200, 700);
  await fire('pointermove', 2, 1300, 700);
  await fire('pointerup', 2, 1300, 700);
  await fire('pointerup', 1, 1100, 700);
  await expect(page.getByTestId('zoom-level')).toHaveText('200%');
});

test('performance: 1,000 cards render only near the viewport; dragging all 1,000 with 1,600 arrows stays within the frame budget', async ({ page }) => {
  await api('/api/canvases', 'POST', { name: 'Large', doc: largeCanvas(1000, 1600) });
  await open(page, 'large');
  await page.keyboard.press('ControlOrMeta+0');
  const rendered = await page.locator('[data-node-id]').count();
  expect(rendered).toBeLessThan(200); // virtualised above 300 nodes
  // Zoomed to fit, every card and arrow is on screen: the worst case for a drag.
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  await expect.poll(() => page.locator('[data-node-id]').count()).toBe(1000);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('[data-node-id][aria-pressed="true"]')).toHaveCount(1000);
  // Grab a card in the middle (the top-left one sits under the name chip when fitted). n528 is at (5120, 3200).
  const first = (await card(page, 'n528').boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push(now - last);
      last = now;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(first.x + 4, first.y + 4);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) await page.mouse.move(first.x + 4 + i * 3, first.y + 4 + i * 2);
  await page.mouse.up();
  const frames: number[] = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames.slice(2);
  });
  frames.sort((a, b) => a - b);
  const median = frames[Math.floor(frames.length / 2)];
  const p90 = frames[Math.floor(frames.length * 0.9)];
  test.info().annotations.push({ type: 'drag frame time, 1,000 cards (median / p90 ms)', description: `${median.toFixed(1)} / ${p90.toFixed(1)}` });
  expect(median).toBeLessThan(1000 / 50); // 50 fps or better
  const k = await page.getByTestId('canvas-plane').evaluate((el) => Number(/scale\(([-\d.]+)\)/.exec(el.style.transform)![1]));
  await expect.poll(() => Math.abs(nodeIn('n528', 'large')!.x - (5120 + 180 / k))).toBeLessThanOrEqual(8);
  expect(nodeIn('n528', 'large')!.x % 8).toBe(0);
  expect(nodeIn('n528', 'large')!.x - 5120).toBe(nodeIn('n0', 'large')!.x); // every card moved together
  expect(file('large').nodes).toHaveLength(1000);
});
