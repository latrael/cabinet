// Issue #35: labelled arrows between cards. Create by dragging from a dot, by Connect and by
// the C key; label, direction, colour; re-attach; move; delete; undo; Obsidian round-trip.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasEdge } from '../packages/core/src/canvas.ts';
import { mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

const PORT = 4836;
let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

const reset = async (doc: CanvasDocument = mainCanvasDoc()) => {
  const main = await api('/api/canvases/main');
  await api('/api/canvases/main', 'PUT', { doc, baseHash: main.hash });
};

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir, PORT);
  await api('/api/canvases'); // Main comes with the sample library; seeded if not
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  await reset();
});

const file = (): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', 'main.canvas'), 'utf8'));
const edges = () => file().edges;
const edgeIn = (id: string): CanvasEdge | undefined => edges().find((e) => e.id === id);
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const dot = (page: Page, id: string, side: string) => page.locator(`[data-dot-node="${id}"][data-side="${side}"]`);
const label = (page: Page, text: string) => page.locator('.cv-edge-label', { hasText: text });
const editor = (page: Page) => page.getByTestId('arrow-editor');
const announcer = (page: Page) => page.getByTestId('canvas-announcer');
const linePath = (page: Page, id: string) => page.locator(`[data-edge-id="${id}"] .cv-edge-line`).getAttribute('d');

async function open(page: Page) {
  await page.goto(`${srv.url}/canvases/main`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+0');
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
}

async function centreOf(l: Locator) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, opts: { release?: boolean } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  if (opts.release !== false) await page.mouse.up();
}

test('hover shows four dots; dragging from one to a card connects at its nearest side, then the label field opens', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('connection-dot')).toHaveCount(0);
  const rooms = await centreOf(card(page, 'n-rooms'));
  await page.mouse.move(rooms.x, rooms.y);
  await expect(page.locator('[data-dot-node="n-rooms"]')).toHaveCount(4);
  const d = await centreOf(dot(page, 'n-rooms', 'right'));
  expect(Math.round(d.x)).toBe(Math.round(rooms.box.x + rooms.box.width));
  expect(Math.round(d.box.width)).toBe(13);

  // Drag towards the top of the primer card: dashed line, blue ring, snaps to its top side.
  const primer = (await card(page, 'n-primer').boundingBox())!;
  const drop = { x: primer.x + primer.width / 2, y: primer.y + 14 };
  await dragTo(page, d, drop, { release: false });
  await expect(page.getByTestId('connect-line')).toBeVisible();
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', 'n-primer');
  await expect(page.getByTestId('connect-hint')).toHaveText('Release to connect.');
  await page.mouse.up();
  await expect(page.getByTestId('connect-line')).toHaveCount(0);
  await expect(page.getByTestId('connect-hint')).toHaveCount(0);

  await expect.poll(() => edges().length).toBe(5);
  const made = edges().at(-1)!;
  expect(made).toMatchObject({ fromNode: 'n-rooms', fromSide: 'right', toNode: 'n-primer', toSide: 'top', toEnd: 'arrow' });
  expect(made.label).toBeUndefined();

  // The label field is open at the midpoint with suggestions: this canvas's labels first.
  await expect(editor(page)).toBeVisible();
  const input = page.getByTestId('arrow-label-input');
  await expect(input).toBeFocused();
  await expect(editor(page).getByRole('group', { name: 'Suggested labels' }).getByRole('button')).toHaveText(['Supports', 'Related to', 'Informs', 'Derives from', 'Contradicts', 'Example of']);
  await expect(page.locator(`[data-edge-id="${made.id}"]`)).toHaveAttribute('data-selected', 'true');
  await input.fill('Example of');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeHidden();
  await expect.poll(() => edgeIn(made.id)?.label).toBe('Example of');
  await expect(label(page, 'Example of')).toBeVisible();

  // Undo removes the label, then the arrow.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edgeIn(made.id)?.label).toBeUndefined();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edges().length).toBe(4);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => edges().length).toBe(5);
});

test('Enter or Esc keeps the new arrow with a blank label', async ({ page }) => {
  await open(page);
  const calm = await centreOf(card(page, 'n-calm'));
  await page.mouse.move(calm.x, calm.y);
  const d = await centreOf(dot(page, 'n-calm', 'left'));
  const lamp = await centreOf(card(page, 'n-lamp'));
  await dragTo(page, d, lamp);
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeHidden();
  await expect.poll(() => edges().length).toBe(5);
  expect(edges().at(-1)).toMatchObject({ fromNode: 'n-calm', fromSide: 'left', toNode: 'n-lamp' });
  expect(edges().at(-1)!.label).toBeUndefined();
});

test('dropping on empty canvas makes a connected text card there; self-loops are refused', async ({ page }) => {
  await open(page);
  const primer = await centreOf(card(page, 'n-primer'));
  await page.mouse.move(primer.x, primer.y);
  const d = await centreOf(dot(page, 'n-primer', 'right'));

  // Back onto the same card: nothing happens.
  await dragTo(page, d, { x: primer.x - 30, y: primer.y });
  await expect(editor(page)).toBeHidden();
  await page.waitForTimeout(500);
  expect(edges()).toHaveLength(4);
  expect(file().nodes).toHaveLength(7);

  await page.mouse.move(primer.x, primer.y);
  const drop = { x: d.x + 220, y: d.y + 10 };
  await dragTo(page, d, drop, { release: false });
  // Mockup 05: the hint says what releasing here will do.
  await expect(page.getByTestId('connect-hint')).toHaveText(
    'Release on a card to connect. Release on empty canvas to add a new text card there.',
  );
  await page.mouse.up();
  await expect.poll(() => file().nodes.length).toBe(8);
  const node = file().nodes.at(-1)!;
  expect(node.type).toBe('text');
  const edge = edges().at(-1)!;
  expect(edge).toMatchObject({ fromNode: 'n-primer', fromSide: 'right', toNode: node.id, toSide: 'left', toEnd: 'arrow' });
  // It opens for typing straight away.
  await expect(card(page, node.id)).toHaveAttribute('data-editing', 'true');
  await expect(page.getByRole('textbox', { name: 'Text card' })).toBeFocused();
  const box = (await card(page, node.id).boundingBox())!;
  expect(Math.abs(box.x - drop.x)).toBeLessThanOrEqual(8); // its left side sits where the arrow was released
  expect(Math.abs(box.y + box.height / 2 - drop.y)).toBeLessThanOrEqual(8);
  await expect(announcer(page)).toHaveText(/Added a text card connected to A primer on small-room acoustics/);

  // One step: undo removes the card and its arrow together.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => [file().nodes.length, edges().length]).toEqual([7, 4]);
});

test('keyboard: C, arrow keys and Enter connect with no mouse; Connect in the selection bar works by keyboard and by click', async ({ page }) => {
  await open(page);
  await card(page, 'n-rooms').focus();
  await expect(card(page, 'n-rooms')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('c');
  await expect(announcer(page)).toHaveText(/Connecting from Japanese listening rooms\..*Bulb colour temperature|Connecting from Japanese listening rooms\./);
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', 'n-bulb'); // the nearest card
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', 'n-calm');
  await page.keyboard.press('Enter');
  await expect.poll(() => edges().length).toBe(5);
  expect(edges().at(-1)).toMatchObject({ fromNode: 'n-rooms', fromSide: 'bottom', toNode: 'n-calm', toSide: 'top' });
  await expect(page.getByTestId('arrow-label-input')).toBeFocused();
  await page.keyboard.type('Supports');
  await page.keyboard.press('Enter');
  await expect.poll(() => edges().at(-1)!.label).toBe('Supports');

  // Esc cancels a pending connection.
  await card(page, 'n-calm').focus();
  await page.keyboard.press('c');
  await expect(page.getByTestId('connect-target')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('connect-target')).toHaveCount(0);
  await expect(announcer(page)).toHaveText('Connection cancelled');
  expect(edges()).toHaveLength(5);

  // Connect in the selection bar, by keyboard.
  await card(page, 'n-primer').click();
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await expect(bar.getByRole('button')).toHaveText(['Open', 'Read', 'Connect', 'Colour', 'Remove']);
  await bar.getByRole('button', { name: 'Connect' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', 'n-rooms');
  await page.keyboard.press('Enter');
  await expect.poll(() => edges().length).toBe(6);
  expect(edges().at(-1)).toMatchObject({ fromNode: 'n-primer', toNode: 'n-rooms' });
  await page.keyboard.press('Escape');

  // And by click: click Connect, then a target card.
  await card(page, 'n-lamp').click();
  await bar.getByRole('button', { name: 'Connect' }).click();
  const calm = await centreOf(card(page, 'n-calm'));
  await page.mouse.move(calm.x, calm.y, { steps: 3 });
  await expect(page.getByTestId('connect-target')).toHaveAttribute('data-node', 'n-calm');
  await page.mouse.click(calm.x, calm.y);
  await expect.poll(() => edges().length).toBe(7);
  expect(edges().at(-1)).toMatchObject({ fromNode: 'n-lamp', toNode: 'n-calm' });
  await expect(editor(page)).toBeVisible();
});

test('the editor sets label, direction and colour; Delete and the editor remove arrows; undo restores them', async ({ page }) => {
  await open(page);
  await label(page, 'Informs').dblclick();
  await expect(editor(page)).toBeVisible();
  const input = page.getByTestId('arrow-label-input');
  await expect(input).toHaveValue('Informs');
  await expect(editor(page).getByRole('button', { name: 'Informs' })).toHaveAttribute('aria-pressed', 'true');

  await editor(page).getByRole('button', { name: 'Contradicts' }).click();
  await expect.poll(() => edgeIn('e-informs')?.label).toBe('Contradicts');
  await editor(page).getByRole('radio', { name: 'Both ways' }).click();
  await expect.poll(() => [edgeIn('e-informs')?.fromEnd, edgeIn('e-informs')?.toEnd]).toEqual(['arrow', 'arrow']);
  await expect(page.locator('[data-edge-id="e-informs"] .cv-arrowhead')).toHaveCount(2);
  await editor(page).getByRole('radio', { name: 'No arrowheads' }).click();
  await expect.poll(() => [edgeIn('e-informs')?.fromEnd, edgeIn('e-informs')?.toEnd]).toEqual(['none', 'none']);
  await expect(page.locator('[data-edge-id="e-informs"] .cv-arrowhead')).toHaveCount(0);
  await editor(page).getByRole('button', { name: 'Green', exact: true }).click();
  await expect.poll(() => edgeIn('e-informs')?.color).toBe('4');
  await editor(page).getByRole('button', { name: 'No colour' }).click();
  await expect.poll(() => edgeIn('e-informs')?.color).toBeUndefined();
  await editor(page).getByRole('button', { name: 'Cyan', exact: true }).click();
  await expect.poll(() => edgeIn('e-informs')?.color).toBe('5');

  // Click elsewhere: closes; the arrow is drawn in its colour once deselected.
  await page.mouse.click(1300, 860);
  await expect(editor(page)).toBeHidden();
  await expect(page.locator('[data-edge-id="e-informs"]')).toHaveCSS('color', 'rgb(31, 111, 120)');

  // Enter on a selected arrow opens the editor; Delete in it removes the arrow.
  await label(page, 'Contradicts').click();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await page.getByTestId('arrow-delete').click();
  await expect.poll(() => edgeIn('e-informs')).toBeUndefined();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edgeIn('e-informs')?.label).toBe('Contradicts');

  // The Delete key removes the selected arrow; undo brings it back.
  await label(page, 'Supports').click();
  await expect(page.locator('[data-edge-id="e-supports"]')).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Delete');
  await expect.poll(() => edgeIn('e-supports')).toBeUndefined();
  await expect(announcer(page)).toHaveText('Removed the arrow');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edgeIn('e-supports')?.label).toBe('Supports');
});

test('arrows follow cards live while moving and resizing; removing a card removes its arrows and undo restores both', async ({ page }) => {
  await open(page);
  const before = await linePath(page, 'e-supports');
  const rooms = await centreOf(card(page, 'n-rooms'));
  await dragTo(page, rooms, { x: rooms.x + 80, y: rooms.y + 40 }, { release: false });
  const during = await linePath(page, 'e-supports');
  expect(during).not.toBe(before);
  await page.mouse.up();
  await expect.poll(() => file().nodes.find((n) => n.id === 'n-rooms')!.x).toBe(792);
  expect(await linePath(page, 'e-supports')).toBe(during);

  // Resize the bulb card from its right edge: the arrow into that side follows.
  await card(page, 'n-bulb').click();
  // (The middle of the side is the connection dot, so grab the side strip above it.)
  const strip = (await page.locator('[data-handle="e"]').boundingBox())!;
  const handle = { x: strip.x + strip.width / 2, y: strip.y + 16 };
  const r0 = await linePath(page, 'e-supports');
  await dragTo(page, handle, { x: handle.x + 48, y: handle.y }, { release: false });
  expect(await linePath(page, 'e-supports')).not.toBe(r0);
  await page.mouse.up();

  await card(page, 'n-bulb').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => edges().map((e) => e.id)).toEqual(['e-informs', 'e-derives']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edges().map((e) => e.id)).toEqual(['e-supports', 'e-related', 'e-informs', 'e-derives']);
});

test('dragging an arrow end onto another card re-attaches it; onto its other end is refused', async ({ page }) => {
  await open(page);
  await label(page, 'Supports').click();
  const end = page.getByTestId('arrow-end-to');
  await expect(end).toBeVisible();
  const lamp = (await card(page, 'n-lamp').boundingBox())!;
  await dragTo(page, await centreOf(end), { x: lamp.x + lamp.width - 10, y: lamp.y + lamp.height / 2 });
  await expect.poll(() => [edgeIn('e-supports')?.toNode, edgeIn('e-supports')?.toSide]).toEqual(['n-lamp', 'right']);
  expect(edgeIn('e-supports')).toMatchObject({ fromNode: 'n-rooms', fromSide: 'left', label: 'Supports' });

  // The start end onto the card at the other end: refused. (The arrow is still selected.)
  await expect(page.locator('[data-edge-id="e-supports"]')).toHaveAttribute('data-selected', 'true');
  const start = page.getByTestId('arrow-end-from');
  await dragTo(page, await centreOf(start), { x: lamp.x + 20, y: lamp.y + 20 });
  await expect(announcer(page)).toHaveText('An arrow cannot connect a card to itself');
  expect(edgeIn('e-supports')?.fromNode).toBe('n-rooms');

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => edgeIn('e-supports')?.toNode).toBe('n-bulb');
});

test('duplicate and copy-paste bring the arrows whose two ends are both copied', async ({ page }) => {
  await open(page);
  await card(page, 'n-primer').click();
  await card(page, 'n-calm').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => edges().length).toBe(5);
  const copy = edges().at(-1)!;
  expect(copy.label).toBe('Derives from');
  expect(copy.id).not.toBe('e-derives');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => edges().length).toBe(6);
  expect(edges().at(-1)!.label).toBe('Derives from');
});

test('an arrow from Obsidian keeps every property through an edit', async ({ page }) => {
  const doc = mainCanvasDoc();
  doc.edges.push({ id: 'e-ob', fromNode: 'n-calm', fromSide: 'right', toNode: 'n-primer', toSide: 'bottom', color: '#123456', label: 'Old', 'obsidian:custom': 'keep', styleAttributes: { path: 'dotted' } });
  await reset(doc);
  await open(page);
  await label(page, 'Old').dblclick();
  await page.getByTestId('arrow-label-input').fill('New');
  await page.keyboard.press('Enter');
  await expect.poll(() => edgeIn('e-ob')?.label).toBe('New');
  await label(page, 'New').dblclick();
  await editor(page).getByRole('radio', { name: 'Both ways' }).click();
  await expect.poll(() => edgeIn('e-ob')?.fromEnd).toBe('arrow');
  expect(edgeIn('e-ob')).toEqual({
    id: 'e-ob',
    fromNode: 'n-calm',
    fromSide: 'right',
    fromEnd: 'arrow',
    toNode: 'n-primer',
    toSide: 'bottom',
    toEnd: 'arrow',
    color: '#123456',
    label: 'New',
    'obsidian:custom': 'keep',
    styleAttributes: { path: 'dotted' },
  });
});

test('touch: the selected card shows dots with 24px targets, and dragging one connects', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  await blockInternet(page);
  await open(page);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  await card(page, 'n-rooms').tap();
  await expect(page.locator('[data-dot-node="n-rooms"]')).toHaveCount(4);
  const target = await dot(page, 'n-rooms', 'bottom').evaluate((el) => {
    const after = getComputedStyle(el, '::after');
    return [el.getBoundingClientRect().width - parseFloat(after.left) - parseFloat(after.right)];
  });
  expect(target[0]).toBe(24);

  const d = await centreOf(dot(page, 'n-rooms', 'bottom'));
  const primer = await centreOf(card(page, 'n-primer'));
  const vp = page.locator('[data-canvas-viewport]');
  const fire = (l: Locator, type: string, x: number, y: number) =>
    l.dispatchEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true });
  await fire(dot(page, 'n-rooms', 'bottom'), 'pointerdown', d.x, d.y);
  await fire(vp, 'pointermove', d.x, d.y + 40);
  await fire(vp, 'pointermove', primer.x, primer.y - 30);
  await fire(vp, 'pointerup', primer.x, primer.y - 30);
  await expect.poll(() => edges().length).toBe(5);
  expect(edges().at(-1)).toMatchObject({ fromNode: 'n-rooms', fromSide: 'bottom', toNode: 'n-primer', toSide: 'top' });
  await context.close();
});
