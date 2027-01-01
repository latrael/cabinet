// Home: what its blocks show of the library, and arranging it: dragging, the arrow keys, adding, removing,
// renaming, sizes and columns. Every check reads the layout back from the server, which is what is kept.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { HomeBlock, HomeColumn } from '../packages/core/src/layout.ts';
import { apiGet, blockInternet, startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary, idOf } from './home-base.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;

const HOME: HomeColumn[] = [
  { width: 1, blocks: [{ id: 'sea', type: 'photo', src: 'print:wave', height: 200 }, { id: 'in', type: 'inbox' }, { id: 'ideas', type: 'kind', kind: 'idea', view: 'list' }] },
  { width: 2, blocks: [{ id: 'today', type: 'today' }, { id: 'work', type: 'kind', kind: 'project', title: 'Working on', view: 'cards', where: { stage: 'Active' } }, { id: 'list', type: 'pages', items: [] }] },
  { width: 1.2, blocks: [{ id: 'later', type: 'from-a-newer-cabinet' }, { id: 'deck', type: 'tasks' }, { id: 'far', type: 'progress' }] },
];

const home = async (): Promise<HomeColumn[]> => (await apiGet(srv.url, '/api/layout')).layout.home;
const order = async () => (await home()).map((c) => c.blocks.map((b) => b.id).join(' '));
const block = async (id: string): Promise<HomeBlock | undefined> => (await home()).flatMap((c) => c.blocks).find((b) => b.id === id);
/** What an agent does too: read the layout, change it, write it back. */
async function setHome(change: (home: HomeColumn[]) => HomeColumn[]) {
  const now = await apiGet(srv.url, '/api/layout');
  const r = await fetch(`${srv.url}/api/layout`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ home: change(now.layout.home), baseHash: now.hash }) });
  expect(r.ok).toBe(true);
}

const at = (page: Page, id: string) => page.locator(`[data-slot="${id}"]`);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tray = (page: Page) => page.getByTestId('home-tray');
async function arrange(page: Page) {
  await page.goto(srv.url + '/');
  await button(page, 'Arrange').click();
  await expect(tray(page)).toBeVisible();
}
/** Take hold of something and bring it over a place, without letting go. */
async function dragOver(page: Page, from: Locator, over: Locator, y = 8) {
  await over.scrollIntoViewIfNeeded();
  const [a, b] = [(await from.boundingBox())!, (await over.boundingBox())!];
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 3, b.y + y, { steps: 8 });
}

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  srv = await startCabinet(lib.dir);
});
test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});
test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  await setHome(() => HOME);
});

test('the blocks show what is in the library, and lead there', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(at(page, 'work').getByRole('link', { name: /Paper lantern/ })).toContainText('Glue the last three ribs');
  // Parked projects aren't at the stage it asks for.
  await expect(at(page, 'work')).not.toContainText('Turntable restoration');
  await expect(at(page, 'deck').getByRole('heading', { name: 'On deck' })).toBeVisible();
  // A task in today's note is there, and not a second time under it.
  await expect(page.getByTestId('day-note')).toContainText('Call Theo about the hall key');
  await expect(at(page, 'deck')).toContainText('Glue the last three ribs');
  await expect(at(page, 'deck')).not.toContainText('Call Theo about the hall key');
  await expect(at(page, 'far')).toContainText('4 of 12');
  await expect(at(page, 'in')).toContainText('waiting');
  // Nothing to show: an empty list, and a kind of block this Cabinet doesn't know.
  await expect(page.locator('[data-block="list"], [data-block="later"]')).toHaveCount(0);
  await at(page, 'work').getByRole('link', { name: 'Working on' }).click();
  await expect(page).toHaveURL(/\/project/);
});

test('blocks move by dragging and by the arrow keys, and stay there', async ({ page }) => {
  await arrange(page);
  await expect(at(page, 'later')).toContainText('from-a-newer-cabinet');
  await dragOver(page, button(page, 'Move Ideas'), at(page, 'today'));
  await expect(at(page, 'today')).toHaveAttribute('data-before', 'true');
  await page.mouse.up();
  await expect.poll(order).toEqual(['sea in', 'ideas today work list', 'later deck far']);

  const grip = button(page, 'Move On deck');
  await grip.focus();
  await page.keyboard.press('ArrowUp');
  await expect(grip).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(grip).toBeFocused();
  await expect.poll(order).toEqual(['sea in', 'deck ideas today work list', 'later far']);

  // Escape lets go of a drag, and the next one ends arranging.
  await dragOver(page, grip, at(page, 'sea'));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(tray(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tray(page)).toHaveCount(0);
  expect(await order()).toEqual(['sea in', 'deck ideas today work list', 'later far']);
  await page.reload();
  await expect(page.locator('.hm-col').nth(1).locator('[data-slot]').first()).toHaveAttribute('data-slot', 'deck');
});

test('nothing is lost when an agent changes Home during a drag', async ({ page }) => {
  await arrange(page);
  await dragOver(page, button(page, 'Move Ideas'), at(page, 'today'));
  await setHome(([a, b, c]) => [{ ...a, blocks: a.blocks.filter((x) => x.id !== 'in') }, b, { ...c, blocks: [...c.blocks, { id: 'note', type: 'text', text: 'Left by an agent' }] }]);
  await page.mouse.up();
  await expect.poll(order).toEqual(['sea', 'ideas today work list', 'later deck far note']);
  await expect(at(page, 'note').getByRole('textbox', { name: 'Text' })).toHaveValue('Left by an agent');
});

test('blocks can be added, changed, renamed and removed, and Undo puts them back', async ({ page }) => {
  await arrange(page);
  await tray(page).getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('Ask about [[sourdough]]');
  await expect.poll(async () => (await block('text-1'))?.text).toBe('Ask about [[sourdough]]');

  await dragOver(page, tray(page).getByRole('button', { name: 'Canvas' }), at(page, 'sea'), 4);
  await page.mouse.up();
  await expect.poll(async () => (await order())[0]).toMatch(/^canvas-1 sea in ideas/);

  await page.getByRole('textbox', { name: 'Title of Working on' }).fill('On the bench');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await block('work'))?.title).toBe('On the bench');
  await button(page, 'What On the bench shows').click();
  await page.getByRole('button', { name: 'Parked' }).click();
  await expect.poll(async () => (await block('work'))?.where).toEqual({ stage: 'Parked' });
  await page.keyboard.press('Escape');
  await expect(at(page, 'work')).toContainText('Turntable restoration');

  // From the sidebar into a list of pages.
  await page.getByTestId('sidebar').getByRole('link', { name: 'Paper lantern' }).first().dragTo(button(page, 'Add a page'));
  await expect.poll(async () => (await block('list'))?.items).toEqual([`item:${idOf('paper-lantern')}`]);

  await button(page, 'Remove Today’s note').click();
  await expect.poll(async () => await block('today')).toBeUndefined();
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(async () => (await order())[1]).toMatch(/^today work list/);

  await button(page, 'Done').click();
  await expect(page.getByTestId('home').getByRole('link', { name: 'sourdough' })).toBeVisible();
});

test('pictures and columns take the size they are given', async ({ page }) => {
  await arrange(page);
  const edge = page.getByRole('separator', { name: 'Height of Photo' });
  await dragOver(page, edge, edge, 60);
  await page.mouse.up();
  await expect.poll(async () => (await block('sea'))?.height).toBeGreaterThan(240);

  await button(page, 'Change the photo').click();
  await page.getByRole('dialog', { name: 'Pick a picture' }).getByRole('button', { name: /^Shower Below the Summit/ }).click();
  await expect.poll(async () => (await block('sea'))?.src).not.toBe('print:wave');

  const line = page.getByRole('separator', { name: 'Between columns 1 and 2' });
  await line.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await home())[0].width).toBeGreaterThan(1);
  const [a, b] = await home();
  expect(a.width + b.width).toBeCloseTo(3, 1);

  await button(page, 'One column less').click();
  await expect.poll(order).toEqual(['sea in ideas', 'today work list later deck far']);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(order).toEqual(['sea in ideas', 'today work list', 'later deck far']);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the columns are under each other, the widest first, and blocks move on into the next', async ({ page }) => {
    await arrange(page);
    const top = async (id: string) => (await at(page, id).boundingBox())!.y;
    expect(await top('today')).toBeLessThan(await top('sea'));
    expect(await top('sea')).toBeLessThan(await top('deck'));
    await button(page, 'Move Pages').focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(order).toEqual(['list sea in ideas', 'today work', 'later deck far']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
});

test('with an empty library, Home says how to begin', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'cabinet-e2e-'));
  const empty = await startCabinet(join(dir, 'Cabinet'));
  try {
    await page.goto(empty.url + '/');
    await expect(page.getByRole('heading', { name: 'A few ways to begin' })).toBeVisible();
    await expect(page.locator('.hm-photo').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'On deck' })).toHaveCount(0);
    await button(page, 'Save a link, a picture or a file').click();
    await expect(page.getByTestId('capture-sheet')).toBeVisible();
  } finally {
    await empty.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
