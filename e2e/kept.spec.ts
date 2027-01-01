// Nothing typed or arranged is lost: when the server is away for a moment, when the page is left in the middle of a word,
// when something changed somewhere else meanwhile. And where the keyboard is after a menu closes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { HomeBlock } from '../packages/core/src/layout.ts';
import { apiGet, blockInternet, startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary, idOf } from './home-base.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  srv = await startCabinet(lib.dir);
});
test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});
test.beforeEach(async ({ page }) => blockInternet(page));

const send = async (method: string, path: string, json?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: json === undefined ? {} : { 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const layout = async () => (await apiGet(srv.url, '/api/layout')).layout as { pins: string[]; home: Array<{ width: number; blocks: HomeBlock[] }> };
const setHome = (...blocks: HomeBlock[]) => send('PUT', '/api/layout', { home: [{ width: 1, blocks }] });
const textOf = async (id: string) => (await layout()).home.flatMap((c) => c.blocks).find((b) => b.id === id)?.text;
const file = (path: string) => readFileSync(join(lib.dir, path), 'utf8');

const sidebar = (page: Page) => page.getByTestId('sidebar');
const row = (page: Page, name: string) => page.getByTestId('kinds').getByRole('link', { name, exact: true });
const pins = (page: Page) => page.getByTestId('pins').getByRole('link');
const tabs = (page: Page) => page.getByTestId('tabs').getByRole('tab');
const next = (page: Page) => page.getByTestId('fields').locator('.pg-field', { has: page.getByRole('heading', { name: 'Next', exact: true }) }).getByRole('textbox');

test('text on Home is kept when the server is away, and when the page is closed right after typing', async ({ page }) => {
  await setHome({ id: 'words', type: 'text', text: '' });
  await page.goto(srv.url + '/');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const field = page.locator('[data-slot="words"]').getByRole('textbox', { name: 'Text' });

  await page.route('**/api/layout', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
  await field.fill('Typed while it was away.');
  await expect(page.getByText('Cabinet doesn’t answer. What you changed on Home is saved as soon as it does.')).toBeVisible();
  await expect(field).toHaveValue('Typed while it was away.');
  expect(await textOf('words')).toBe('');
  await page.unroute('**/api/layout');
  await expect.poll(() => textOf('words'), { timeout: 10_000 }).toBe('Typed while it was away.');

  await field.fill('Typed, and gone.');
  await page.reload();
  await expect.poll(() => textOf('words')).toBe('Typed, and gone.');
});

test('a text block can’t restyle the page, and a link in it to a note that isn’t there makes one', async ({ page }) => {
  await setHome({ id: 'words', type: 'text', text: 'Before. <style>body { display: none }</style> See [[Shelf plans]].' });
  await page.goto(srv.url + '/');
  const words = page.locator('[data-slot="words"]');
  await expect(words).toContainText('Before.');
  await expect(words.locator('style')).toHaveCount(0);
  await words.getByText('Shelf plans').click();
  await expect(page.getByTestId('item-title')).toHaveValue('Shelf plans');
});

test('a field is kept when you go back or close the page with the cursor still in it', async ({ page }) => {
  const path = 'notes/Projects/paper-lantern.md';
  await page.goto(srv.url + '/library');
  await row(page, 'Paper lantern').click();
  await next(page).fill('Cut the first panel');
  await page.goBack();
  await expect(page).toHaveURL(srv.url + '/library');
  await expect.poll(() => file(path)).toContain('next: Cut the first panel');

  await page.goForward();
  await next(page).fill('Cut the second panel');
  await page.reload();
  await expect.poll(() => file(path)).toContain('next: Cut the second panel');
  await expect(next(page)).toHaveValue('Cut the second panel');
});

test('pinning leaves the pins alone that came from somewhere else meanwhile', async ({ page }) => {
  await send('PUT', '/api/layout', { pins: ['kind:project'] });
  // This page doesn't hear of any changes.
  await page.route('**/api/events**', (r) => r.abort());
  await page.goto(srv.url + '/');
  await expect(pins(page)).toHaveCount(1);
  await send('PUT', '/api/layout', { pins: ['kind:project', 'kind:idea'] });
  await row(page, 'Paper lantern').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin to sidebar' }).click();
  await expect.poll(async () => (await layout()).pins).toEqual(['kind:project', 'kind:idea', `item:${idOf('paper-lantern')}`]);
  await expect(pins(page)).toHaveCount(3);
});

test('a stage with a new name is followed on Home and by pinned searches', async ({ page }) => {
  await setHome({ id: 'work', type: 'kind', kind: 'project', view: 'list', where: { stage: 'Active' } });
  await send('PUT', '/api/layout', { pins: ['search:kind:project status:active'] });
  await page.goto(srv.url + '/');
  const work = page.locator('[data-slot="work"]');
  await expect(work).toContainText('Paper lantern');
  await page.getByTestId('kinds').getByRole('link', { name: /^Projects/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit this kind' }).click();
  const editor = page.getByTestId('kind-editor');
  await editor.getByRole('textbox', { name: 'Name of the choice' }).first().fill('In the works');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect.poll(async () => (await layout()).pins).toEqual(['search:kind:project status:in-the-works']);
  await expect.poll(async () => (await layout()).home[0].blocks[0].where).toEqual({ stage: 'In the works' });
  await expect.poll(() => file('notes/Projects/paper-lantern.md')).toContain('stage: In the works');
  await expect(work).toContainText('Paper lantern');
});

test('each window has tabs of its own, and a page opened by its address doesn’t take one', async ({ page, context }) => {
  await page.goto(srv.url + '/');
  await row(page, 'Paper lantern').click();
  await expect(tabs(page)).toHaveText(['Paper lantern']);
  const other = await context.newPage();
  await other.goto(`${srv.url}/notes/${idOf('bread-club')}`);
  await expect(tabs(other)).toHaveText(['Paper lantern', 'Neighborhood bread club']);
  await page.getByTestId('kinds').getByRole('link', { name: 'Reading corner', exact: true }).click({ modifiers: ['ControlOrMeta'] });
  await expect(tabs(page)).toHaveText(['Paper lantern', 'Reading corner']);
  await other.reload();
  await expect(tabs(other)).toHaveText(['Paper lantern', 'Neighborhood bread club']);
  await page.reload();
  await expect(tabs(page)).toHaveText(['Paper lantern', 'Reading corner']);
  await other.close();
});

test('what is beside goes when it is deleted', async ({ page }) => {
  const { item } = await send('POST', '/api/notes', { title: 'For a moment', body: 'Not for long.' });
  await send('PUT', '/api/layout', { pins: [`item:${item.id}`] });
  await page.goto(srv.url + '/library');
  await pins(page).first().click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('beside')).toContainText('Not for long.');
  await send('DELETE', `/api/items/${item.id}`);
  await expect(page.getByTestId('beside')).toHaveCount(0);
  await expect(pins(page)).toHaveCount(0);
});

test('typing on right after Enter keeps the line where Enter was pressed', async ({ page }) => {
  const { item } = await send('POST', '/api/notes', { title: 'Fast', body: '' });
  await page.goto(`${srv.url}/notes/${item.id}`);
  await page.getByTestId('notes-editor').locator('.cm-content').click();
  await page.keyboard.type('either /or\nand then\nsee [[nothing like it\nthe end');
  await expect.poll(() => file(item.path)).toContain('either /or\n\nand then\n\nsee [[nothing like it\n\nthe end');
});

test('a menu closed with Escape gives the keyboard back to its button', async ({ page }) => {
  await page.goto(`${srv.url}/notes/${idOf('paper-lantern')}`);
  const more = page.getByRole('button', { name: 'More', exact: true }).first();
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(more).toBeFocused();
});

test.describe('a narrow window', () => {
  test.use({ viewport: { width: 940, height: 800 } });

  test('what is beside makes way for the next page', async ({ page }) => {
    await page.goto(srv.url + '/library');
    await row(page, 'Paper lantern').click({ modifiers: ['Shift'] });
    const beside = page.getByTestId('beside');
    await expect(beside).toBeVisible();
    await sidebar(page).getByRole('link', { name: 'Tasks' }).click();
    await expect(page).toHaveURL(srv.url + '/tasks');
    await expect(beside).toHaveCount(0);
  });
});
