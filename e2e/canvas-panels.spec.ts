// Issues #43 and #44: the canvas side panels. The reader on the left (R, the selection bar's
// Read, links inside it, Back, full page, resize and its memory, Esc and focus, the phone sheet)
// and Ask on the right (no model set up, the canvas scope sent to the Ask pipeline, citations
// that select their card, "Add to canvas" as one undo step, sharing the right with the drawer).
//
// The server runs without AI, so Ask's model is mocked at the network: `/api/ai/status` says a
// model is ready and `/api/chat` answers with a fixed NDJSON stream (the format the server
// streams; the server side of the scope is covered in packages/ai/test/ai.test.ts).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import type { CanvasDocument } from '../packages/core/src/canvas.ts';
import { mainCanvasDoc } from './fixtures/canvas.ts';
import { blockInternet, shot, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

const PORT = 4871;
let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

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
  const main = await api('/api/canvases/main');
  await api('/api/canvases/main', 'PUT', { doc: mainCanvasDoc(), baseHash: main.hash });
});

const file = (): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', 'main.canvas'), 'utf8'));
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const reader = (page: Page) => page.getByTestId('canvas-reader');
const ask = (page: Page) => page.getByTestId('canvas-ask');
const activeNode = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-node-id') ?? null);

async function open(page: Page) {
  await page.goto(`${srv.url}/canvases/main`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(card(page, 'n-rooms')).toBeVisible();
}

async function item(slug: string) {
  const { id } = await api(`/api/resolve?ref=${slug}`);
  const d = await api(`/api/items/${id}`);
  return { id: d.item.id as string, title: d.item.title as string, type: d.item.type as string, slug };
}

// ------------------------------------------------------------------ reader (#43)

test('R reads the selected card beside the canvas, which shrinks and keeps its camera; Esc closes it and the card gets the keyboard back', async ({ page }) => {
  await open(page);
  const zoom = await page.getByTestId('zoom-level').textContent();
  const canvasBefore = (await page.getByTestId('canvas').boundingBox())!;

  await card(page, 'n-calm').click();
  await page.keyboard.press('r');
  await expect(reader(page)).toBeVisible();
  await expect(page.getByTestId('item-reader-title')).toHaveText('What makes a room calm');
  await expect(reader(page).getByText('Three things keep coming up')).toBeVisible();

  // The panel pushes the canvas area aside instead of covering it.
  const panel = (await reader(page).boundingBox())!;
  const canvasAfter = (await page.getByTestId('canvas').boundingBox())!;
  expect(Math.round(canvasAfter.x)).toBe(Math.round(panel.x + panel.width));
  expect(canvasAfter.width).toBeLessThan(canvasBefore.width - 300);
  await expect(page.getByTestId('zoom-level')).toHaveText(zoom!);
  // The card it was opened from stays in view and selected.
  const c = (await card(page, 'n-calm').boundingBox())!;
  expect(c.x).toBeGreaterThanOrEqual(canvasAfter.x);
  expect(c.x + c.width).toBeLessThanOrEqual(canvasAfter.x + canvasAfter.width + 1);
  await expect(card(page, 'n-calm')).toHaveAttribute('data-selected');
  await shot(page, 'canvas-reader.png');

  // Canvas shortcuts do not fire from inside the panel.
  await reader(page).locator('.cv-reader-body').focus();
  await page.keyboard.press('Delete');
  await expect(card(page, 'n-calm')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(reader(page)).toBeHidden();
  await expect.poll(() => activeNode(page)).toBe('n-calm');
  await expect(card(page, 'n-calm')).toHaveAttribute('data-selected');
  const back = (await page.getByTestId('canvas').boundingBox())!;
  expect(Math.round(back.width)).toBe(Math.round(canvasBefore.width));
});

test('the selection bar reads a card; links open in place with Back; the full page returns to the canvas', async ({ page }) => {
  await open(page);
  await card(page, 'n-calm').click();
  // Text cards and groups have nothing to read.
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Read' }).click();
  await expect(page.getByTestId('item-reader-title')).toHaveText('What makes a room calm');

  await reader(page).getByRole('link', { name: 'A primer on small-room acoustics' }).first().click();
  await expect(page.getByTestId('item-reader-title')).toHaveText('A primer on small-room acoustics');
  await reader(page).getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('item-reader-title')).toHaveText('What makes a room calm');
  await expect(reader(page).getByRole('button', { name: 'Back' })).toBeHidden();

  // No Read for a text card.
  await page.getByTestId('canvas-reader-close').click();
  await card(page, 't-question').click();
  await expect(page.getByRole('toolbar', { name: 'Selection' })).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Read' })).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(reader(page)).toBeHidden();

  await card(page, 'n-primer').click();
  await page.keyboard.press('r');
  await page.getByTestId('canvas-reader-full').click();
  const primer = await item('room-acoustics-primer');
  await expect(page).toHaveURL(`${srv.url}/item/${primer.id}`);
  await page.goBack();
  await expect(card(page, 'n-primer')).toHaveAttribute('data-selected');
});

test('the reader resizes by dragging or with the arrow keys, and remembers its width', async ({ page }) => {
  await open(page);
  await card(page, 'n-rooms').click();
  await page.keyboard.press('r');
  const handle = page.getByTestId('canvas-reader-resize');
  const w0 = (await reader(page).boundingBox())!.width;
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 120, h.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await reader(page).boundingBox())!.width)).toBe(Math.round(w0 + 120));

  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Math.round((await reader(page).boundingBox())!.width)).toBe(Math.round(w0 + 104));
  await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(w0 + 104)));

  await page.reload();
  await expect(card(page, 'n-rooms')).toBeVisible();
  await card(page, 'n-rooms').click();
  await page.keyboard.press('r');
  await expect.poll(async () => Math.round((await reader(page).boundingBox())!.width)).toBe(Math.round(w0 + 104));
  await handle.dblclick();
  await expect.poll(async () => Math.round((await reader(page).boundingBox())!.width)).toBe(440);
});

test('on a phone the reader is a full-screen sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await card(page, 'n-calm').click();
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Read' }).click();
  await expect(reader(page)).toBeVisible();
  await expect.poll(async () => (await reader(page).boundingBox())!).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await expect(page.getByTestId('item-reader-title')).toHaveText('What makes a room calm');
  await page.getByTestId('canvas-reader-close').click();
  await expect(reader(page)).toBeHidden();
  await expect(card(page, 'n-calm')).toHaveAttribute('data-selected');
});

// ------------------------------------------------------------------ Ask (#44)

test('without a chat model Ask says so, as the Ask page does, and cannot be sent', async ({ page }) => {
  await open(page);
  await page.getByTestId('canvas-ask-button').click();
  await expect(ask(page)).toBeVisible();
  await expect(page.getByTestId('canvas-ask-unavailable')).toContainText('Ask needs a chat model.');
  await expect(page.getByTestId('canvas-ask-unavailable')).toContainText('AI disabled');
  await expect(page.getByTestId('canvas-ask-input')).toBeDisabled();
  await expect(page.getByTestId('canvas-ask-unavailable').getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings');
  await page.keyboard.press('Escape');
  await expect(ask(page)).toBeHidden();
});

/** Mock a ready model and an answer citing `cited`; returns the bodies POSTed to /api/chat. */
async function mockAsk(page: Page, answer: (cited: Array<Awaited<ReturnType<typeof item>>>) => string, slugs: string[]) {
  const cited = await Promise.all(slugs.map(item));
  const bodies: any[] = [];
  await page.route('**/api/ai/status', (r) => r.fulfill({ json: { provider: 'test', chat: true, embeddings: false, chatModel: 'Test model' } }));
  await page.route('**/api/chat', async (r: Route) => {
    bodies.push(r.request().postDataJSON());
    const events = [
      { t: 'tool', name: 'search', input: { query: 'calm room' } },
      { t: 'text', v: answer(cited).slice(0, 30) },
      { t: 'text', v: answer(cited).slice(30) },
      { t: 'items', items: Object.fromEntries(cited.map((c) => [c.slug, { id: c.id, title: c.title, type: c.type }])) },
      { t: 'done', chatId: 'chat-1' },
    ];
    await r.fulfill({ contentType: 'application/x-ndjson', body: events.map((e) => JSON.stringify(e)).join('\n') + '\n' });
  });
  return { cited, bodies };
}

test('Ask answers from this canvas, cites cards that select and reveal on click, and adds the answer with arrows as one undo step', async ({ page }) => {
  const { cited, bodies } = await mockAsk(
    page,
    ([rooms, primer, morris]) => `Keep the light low and warm [[${rooms.slug}]], and let a bookshelf and a curtain soak up sound [[${primer.slug}]]. Fewer things help too [[${morris.slug}]].`,
    ['japanese-listening-rooms', 'room-acoustics-primer', 'morris-useful-beautiful'],
  );
  await open(page);
  await page.keyboard.press('a');
  await expect(ask(page)).toBeVisible();
  await expect(ask(page).getByText('Answers come from the 5 items on this canvas')).toBeVisible();
  await page.getByTestId('canvas-ask-input').fill('What makes a room calm?');
  await page.keyboard.press('Enter');

  const answer = page.getByTestId('canvas-ask-answer');
  await expect(answer).toContainText('Keep the light low and warm');
  await expect(answer).toContainText('Searched for “calm room”');

  // The canvas narrows the context: its items and its text go to the Ask pipeline.
  expect(bodies).toHaveLength(1);
  const canvas = await api('/api/canvases/main');
  const ids = Object.values(canvas.items as Record<string, { id: string }>).map((i) => i.id);
  expect([...bodies[0].scope.ids].sort()).toEqual([...ids].sort());
  expect(bodies[0].scope.label).toBe('Main');
  expect(bodies[0].scope.notes).toEqual(['Quiet, or just calm?']);
  expect(bodies[0].messages).toEqual([{ role: 'user', content: 'What makes a room calm?' }]);

  // Sources: on-canvas citations select their card and bring it into view.
  const sources = answer.getByTestId('canvas-ask-citation');
  await expect(sources).toHaveText([cited[0].title, cited[1].title, `${cited[2].title}not on canvas`]);
  await page.getByTestId('zoom-level').click();
  await page.getByRole('menuitem', { name: '200%' }).click();
  await sources.nth(1).click();
  await expect(card(page, 'n-primer')).toHaveAttribute('data-selected');
  await expect(card(page, 'n-primer')).toBeInViewport({ ratio: 0.9 });
  const area = (await page.getByTestId('canvas').boundingBox())!;
  const p = (await card(page, 'n-primer').boundingBox())!;
  expect(p.x + p.width).toBeLessThanOrEqual(area.x + area.width + 1);
  // An inline citation does the same.
  await answer.locator('a.wikilink', { hasText: cited[0].title }).click();
  await expect(card(page, 'n-rooms')).toHaveAttribute('data-selected');
  await expect(card(page, 'n-primer')).not.toHaveAttribute('data-selected');
  // A citation that is not on the canvas opens in the reader.
  await sources.nth(2).click();
  await expect(page.getByTestId('item-reader-title')).toHaveText(cited[2].title);
  await page.getByTestId('canvas-reader-close').click();
  await page.getByTestId('zoom-level').click();
  await page.getByRole('menuitem', { name: 'Zoom to fit' }).click();
  await shot(page, 'canvas-ask.png');

  // Add to canvas: a text card with arrows to the cited cards on this canvas, in one step.
  await page.getByTestId('canvas-ask-add').click();
  await expect.poll(() => [file().nodes.length, file().edges.length]).toEqual([8, 6]);
  const added = file().nodes.find((n) => n.type === 'text' && String(n.text).includes('Keep the light low'))!;
  expect(added.text).toContain('**What makes a room calm?**');
  expect(added.text).toContain(`[[${cited[0].slug}]]`);
  const arrows = file().edges.filter((e) => e.fromNode === added.id);
  expect(arrows.map((e) => e.toNode).sort()).toEqual(['n-primer', 'n-rooms']);
  expect(arrows.every((e) => e.label === 'Cites' && e.toEnd === 'arrow')).toBe(true);
  await expect(card(page, added.id)).toHaveAttribute('data-selected');
  await expect.poll(() => activeNode(page)).toBe(added.id);
  await expect(page.getByTestId('canvas-ask-add')).toHaveText('Add to canvas again');

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => [file().nodes.length, file().edges.length]).toEqual([7, 4]);
  await expect(page.getByTestId('canvas-announcer')).toHaveText('Undone: Add answer to canvas');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => [file().nodes.length, file().edges.length]).toEqual([8, 6]);

  // A follow-up keeps the conversation; the whole library sends no scope.
  await page.getByTestId('canvas-ask-scope-library').click();
  await page.getByTestId('canvas-ask-input').fill('And for a bedroom?');
  await page.getByTestId('canvas-ask-input').press('Enter');
  await expect(page.getByTestId('canvas-ask-answer')).toHaveCount(2);
  expect(bodies[1].scope).toBeUndefined();
  expect(bodies[1].chatId).toBe('chat-1');
  expect(bodies[1].messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
});

test('Ask and the library drawer share the right side; the reader works beside either', async ({ page }) => {
  await mockAsk(page, () => 'Nothing on the canvas says so.', []);
  await open(page);
  await card(page, 'n-rooms').click();
  await page.keyboard.press('r');
  await expect(reader(page)).toBeVisible();

  await page.getByTestId('canvas-ask-button').click();
  await expect(ask(page)).toBeVisible();
  await expect(page.getByTestId('canvas-ask-button')).toHaveAttribute('aria-pressed', 'true');
  const area = (await page.getByTestId('canvas').boundingBox())!;
  const panel = (await ask(page).boundingBox())!;
  expect(Math.round(area.x + area.width)).toBe(Math.round(panel.x));

  await page.getByTestId('canvas-library-button').click();
  await expect(page.getByTestId('canvas-library-drawer')).toBeVisible();
  await expect(ask(page)).toBeHidden();
  await expect(reader(page)).toBeVisible();

  await page.getByTestId('canvas-ask-button').click();
  await expect(ask(page)).toBeVisible();
  await expect(page.getByTestId('canvas-library-drawer')).toBeHidden();

  // Esc on the canvas first clears the selection, then closes the latest panel.
  await card(page, 'n-rooms').click();
  await page.keyboard.press('Escape');
  await expect(card(page, 'n-rooms')).not.toHaveAttribute('data-selected');
  await expect(ask(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask(page)).toBeHidden();
  await expect(reader(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reader(page)).toBeHidden();
});

test('on a phone Ask is a full-screen sheet', async ({ page }) => {
  await mockAsk(page, ([rooms]) => `Low light [[${rooms.slug}]].`, ['japanese-listening-rooms']);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByTestId('canvas-ask-button').click();
  await expect.poll(async () => (await ask(page).boundingBox())!).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await page.getByTestId('canvas-ask-input').fill('Why?');
  await page.getByTestId('canvas-ask-send').click();
  await expect(page.getByTestId('canvas-ask-citation')).toHaveText(['Japanese listening rooms']);
  await page.getByTestId('canvas-ask-close').click();
  await expect(ask(page)).toBeHidden();
});
