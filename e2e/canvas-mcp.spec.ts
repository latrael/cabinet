// Issue #45: an agent adds to a canvas, or removes from it, over MCP (HTTP, agent token) while the canvas is open.
// A clean page shows the new cards and arrow; a page with unsaved edits opens the conflict dialog.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CanvasDocument } from '../packages/core/src/canvas.ts';
import { mainCanvasDoc } from './fixtures/canvas.ts';
import { ROOT, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;
let token: string;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

/** One MCP tool call over Streamable HTTP, as a remote agent would make it. */
async function mcp(name: string, args: Record<string, unknown>) {
  const r = await fetch(srv.url + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await r.json();
  const text = body.result.content[0].text as string;
  if (body.result.isError) throw new Error(text);
  return JSON.parse(text);
}

test.beforeAll(async () => {
  lib = tempLibrary();
  // Tokens made from the CLI are read when the server starts.
  const out = spawnSync(process.execPath, [join(ROOT, 'apps/cli/src/main.ts'), 'token', 'canvas-bot', '--library', lib.dir], { encoding: 'utf8' });
  token = /cab_[A-Za-z0-9_-]+/.exec(out.stdout)![0];
  srv = await startCabinet(lib.dir);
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

const file = (): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases/main.canvas'), 'utf8'));
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const status = (page: Page) => page.getByTestId('save-status');

async function open(page: Page) {
  await page.goto(`${srv.url}/canvases/main`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(card(page, 'n-rooms')).toBeVisible();
}

test('cards an agent adds appear in the open canvas, joined by a labelled arrow', async ({ page }) => {
  await open(page);
  const listed = await mcp('list_canvases', {});
  expect(listed).toContainEqual(expect.objectContaining({ slug: 'main', nodes: 7, arrows: 4 }));
  const r = await mcp('add_to_canvas', {
    canvas: 'Main',
    cards: [{ item: 'vinyl-care' }, { text: 'Felt under the turntable?' }],
    connect: [{ card: 'n-rooms', label: 'Inspired' }],
  });
  expect(r.added).toHaveLength(2);
  const [item, text] = r.added;
  await expect(card(page, item.id)).toBeVisible();
  await expect(card(page, item.id)).toContainText('Vinyl');
  await expect(card(page, item.id)).toHaveCSS('left', `${item.x}px`);
  await expect(card(page, text.id)).toContainText('Felt under the turntable?');
  for (const a of r.arrows) await expect(page.locator(`[data-edge-id="${a.id}"]`)).toBeAttached();
  await expect(page.locator('.cv-edge-label', { hasText: 'Inspired' })).toHaveCount(2);
  await expect(status(page)).toHaveText('Saved');
  // The page took the agent's version as it is; it did not write a copy of its own.
  expect(file().nodes.map((n) => n.id)).toEqual([...mainCanvasDoc().nodes.map((n) => n.id), item.id, text.id]);
  // Git attribution (agent:canvas-bot) is checked in packages/mcp/test/canvases.test.ts; the server commits after 30 s.
});

test('an agent edit while the page has unsaved edits opens the conflict dialog', async ({ page }) => {
  await open(page);
  // Hold our saves so the agent's change lands while ours is unsaved.
  await page.route('**/api/canvases/main', (route) => (route.request().method() === 'PUT' ? route.abort('failed') : route.continue()));
  await card(page, 'n-rooms').click();
  await page.keyboard.press('ArrowRight');
  await expect(status(page)).toHaveText('Couldn’t save. Retry');
  const r = await mcp('add_to_canvas', { canvas: 'main', cards: [{ text: 'Agent note' }] });
  const dialog = page.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  await page.unroute('**/api/canvases/main');
  await dialog.getByRole('button', { name: 'Use theirs' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, r.added[0].id)).toContainText('Agent note');
  await expect(card(page, 'n-rooms')).toHaveCSS('left', '712px');
  await expect(status(page)).toHaveText('Saved');
});

test('cards an agent removes disappear from the open canvas; deleting the canvas leaves the page', async ({ page }) => {
  await open(page);
  await mcp('remove_from_canvas', { canvas: 'main', cards: ['n-rooms'] });
  await expect(card(page, 'n-rooms')).toHaveCount(0);
  await expect(page.locator('[data-edge-id="e-supports"]')).toHaveCount(0);
  await expect(card(page, 'n-lamp')).toBeVisible();
  await expect(status(page)).toHaveText('Saved');
  expect(file().nodes.some((n) => n.id === 'n-rooms')).toBe(false);

  await api('/api/canvases', 'POST', { name: 'Scratch' });
  await page.goto(`${srv.url}/canvases/scratch`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  const { hash } = await mcp('get_canvas', { canvas: 'scratch' });
  await mcp('delete_canvas', { canvas: 'scratch', base_hash: hash });
  await expect(page).not.toHaveURL(/scratch/);
  expect((await mcp('list_canvases', {})).map((c: { slug: string }) => c.slug)).toEqual(['main']);
});
