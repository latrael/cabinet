// Issue #48: a canvas can write its arrows between notes into the notes as [[links]].

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

const card = (id: string, file: string, x: number) => ({ id, type: 'file', file, x, y: 0, width: 262, height: 140 });
const VINYL = 'notes/vinyl-care.md';
const CALM = 'notes/what-makes-a-room-calm.md';
const CALM_ID = '01KTYWE3W06DHN9WSA3C2A6Z9R';

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir);
  await api('/api/canvases', 'POST', {
    name: 'Rooms',
    doc: { nodes: [card('a', VINYL, 0), card('b', CALM, 400)], edges: [{ id: 'e1', fromNode: 'a', toNode: 'b', label: 'quiet listening' }] },
  });
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

const note = () => readFileSync(join(lib.dir, VINYL), 'utf8');

test('the canvas menu switch writes arrows into the note and takes them out again', async ({ page }) => {
  await page.goto(`${srv.url}/canvases/rooms`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(note()).not.toContain('Canvas links');

  await page.getByRole('button', { name: /canvas menu/ }).click();
  const toggle = page.getByTestId('canvas-link-notes');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(page.getByText('Arrows between notes now link them')).toBeVisible();
  await expect.poll(note).toContain('## Canvas links\n- [[what-makes-a-room-calm]]: quiet listening');

  // The note on the other end lists it under "Linked from".
  await page.goto(`${srv.url}/item/${CALM_ID}`);
  await expect(page.getByTestId('backlinks')).toContainText('Vinyl care');

  // Back on the canvas the switch is on, and turning it off removes the link.
  await page.goto(`${srv.url}/canvases/rooms`);
  await page.getByRole('button', { name: /canvas menu/ }).click();
  await expect(page.getByTestId('canvas-link-notes')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('canvas-link-notes').click();
  await expect.poll(note).not.toContain('Canvas links');
  await expect(page.getByText('Arrows no longer link notes')).toBeVisible();
});
