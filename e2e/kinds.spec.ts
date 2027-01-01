import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary, idOf } from './home-base.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;

/** Notes that look like ideas, and say nothing about it. */
const PLAIN: Record<string, string> = { 'Ideas/tide-clock': 'Tide clock', 'Ideas/odd-shelf': 'A shelf for odd books', 'bench-map': 'Idea: a map of benches' };

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  mkdirSync(join(lib.dir, 'notes/Ideas'), { recursive: true });
  Object.entries(PLAIN).forEach(([path, title], i) => writeFileSync(join(lib.dir, 'notes', `${path}.md`), `---\nid: 01KYYY000000000000000000${i + 10}\ntype: note\ntitle: "${title}"\nstatus: library\ncreated: 2026-01-0${i + 1}T09:00:00Z\nupdated: 2026-01-0${i + 1}T09:00:00Z\n---\n\nA few words.\n`));
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

const file = (path: string) => readFileSync(join(lib.dir, 'notes', `${path}.md`), 'utf8');
const list = (page: Page) => page.getByTestId('kind-page');
const names = (page: Page) => list(page).locator('.kd-name').allTextContents();
const card = (page: Page, name: string) => list(page).locator('.kd-card', { has: page.getByRole('link', { name, exact: true }) });

test('a list is filtered and sorted in the address, and opens the way it was looked at last', async ({ page }) => {
  await page.goto(`${srv.url}/k/project`);
  await expect(list(page).getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(card(page, 'Paper lantern')).toBeVisible();

  await list(page).getByRole('button', { name: /^Parked/ }).click();
  await expect(page).toHaveURL(/where=Parked/);
  // Sourdough is from before there were stages: it is a project that was paused.
  expect(await names(page)).toEqual(['Turntable restoration', 'Sourdough']);
  await list(page).getByRole('button', { name: /^All/ }).click();

  await list(page).getByRole('button', { name: /^Sorted by/ }).click();
  await page.getByRole('menuitem', { name: 'Name' }).click();
  await list(page).getByRole('textbox', { name: 'Filter projects' }).fill('making');
  await expect(page).toHaveURL(/q=making/);
  await expect(page).toHaveURL(/sort=title/);
  const found = await names(page);
  expect(found).toContain('Garden bench');
  expect(found).not.toContain('Neighborhood bread club');
  expect(found).toEqual([...found].sort());

  // All of it is there again after a reload.
  await page.reload();
  await expect(list(page).getByRole('textbox', { name: 'Filter projects' })).toHaveValue('making');
  await expect.poll(() => names(page)).toEqual(found);

  // The view belongs to the kind: it is the same wherever the list is opened from.
  const saved = page.waitForResponse((r) => r.url().includes('/api/kinds') && r.request().method() === 'PUT');
  await list(page).getByRole('button', { name: 'Table', exact: true }).click();
  await saved;
  await page.goto(`${srv.url}/k/project`);
  await expect(list(page).getByRole('table', { name: 'Projects' })).toBeVisible();

  // A choice is changed right in its cell.
  const row = list(page).getByRole('row', { name: /Turntable restoration/ });
  await row.getByRole('button', { name: 'Status: Parked' }).click();
  await page.getByRole('menuitem', { name: 'Active' }).click();
  await expect(row.getByRole('button', { name: 'Status: Active' })).toBeVisible();
  await expect.poll(() => file('Projects/turntable')).toMatch(/^stage: Active$/m);
});

test('a card moves to another stage by dragging it, or from its menu', async ({ page }) => {
  await page.goto(`${srv.url}/k/project?view=board`);
  const column = (name: string) => list(page).locator(`[data-column="${name}"]`);
  await expect(column('Done').getByRole('link', { name: 'Garden bench' })).toBeVisible();
  await column('Done').getByRole('link', { name: 'Garden bench' }).dragTo(column('Parked'));
  await expect(column('Parked').getByRole('link', { name: 'Garden bench' })).toBeVisible();
  await expect.poll(() => file('Projects/garden-bench')).toMatch(/^stage: Parked$/m);

  await column('Parked').getByRole('link', { name: 'Garden bench' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Change status' }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Done' }).press('Enter');
  await expect(column('Done').getByRole('link', { name: 'Garden bench' })).toBeVisible();
  await expect.poll(() => file('Projects/garden-bench')).toMatch(/^stage: Done$/m);

  // A change that can't be saved is taken back.
  await page.route('**/api/items/*', (r) => (r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 500, json: { message: 'The disk is full' } })));
  await column('Done').getByRole('link', { name: 'Garden bench' }).dragTo(column('Active'));
  await expect(page.getByText(/The disk is full/)).toBeVisible();
  await expect(column('Done').getByRole('link', { name: 'Garden bench' })).toBeVisible();
  await page.unroute('**/api/items/*');

  // One made in a column starts there.
  await column('Parked').getByRole('button', { name: 'New project, Parked' }).click();
  await expect(page).toHaveURL(/\/notes\//);
  await page.goto(`${srv.url}/k/project?view=board`);
  await expect(column('Parked').getByRole('link', { name: /untitled/i })).toBeVisible();
});

test('notes that look like ideas become ideas, or are left alone', async ({ page }) => {
  await page.goto(`${srv.url}/k/idea`);
  const hint = page.getByTestId('suggested');
  await hint.getByRole('button', { name: /3 notes look like ideas/ }).click();
  await hint.getByRole('button', { name: '“Tide clock” is not an idea' }).click();
  await expect(hint.getByRole('listitem')).toHaveCount(2);
  await hint.getByRole('button', { name: 'Make them ideas' }).click();
  await expect(hint).toBeHidden();
  await expect(list(page).getByRole('link', { name: 'A shelf for odd books' })).toBeVisible();
  // Its title doesn't have to say so again.
  await expect(list(page).getByRole('link', { name: /a map of benches/i })).toBeVisible();
  expect(file('Ideas/odd-shelf')).toMatch(/^kind: idea$/m);
  expect(file('Ideas/tide-clock')).not.toMatch(/^kind:/m);

  // It isn't asked again.
  await page.reload();
  await expect(list(page).getByRole('link', { name: 'A shelf for odd books' })).toBeVisible();
  await expect(hint).toBeHidden();
});

test('a kind is made, changed and removed, and what was in it stays', async ({ page }) => {
  await page.goto(`${srv.url}/k/project`);
  const sidebar = page.getByTestId('kinds');
  const editor = page.getByTestId('kind-editor');
  await sidebar.getByRole('button', { name: 'New kind' }).click();

  // What is wrong is said next to it.
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByText('Give it a name')).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();

  await editor.getByRole('button', { name: 'Recipe' }).click();
  await editor.getByRole('radio', { name: 'Teal' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/k\/recipe$/);
  await expect(list(page).getByText('No recipes yet')).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Recipes' })).toBeVisible();

  // A project becomes a recipe, and starts at its first stage.
  await page.goto(`${srv.url}/k/project?view=cards`);
  await list(page).getByRole('link', { name: 'Paper lantern' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Make it a…' }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Recipe' }).press('Enter');
  await expect(list(page).getByRole('link', { name: 'Paper lantern' })).toBeHidden();
  await expect.poll(() => file('Projects/paper-lantern')).toMatch(/^stage: To try$/m);

  // A choice with another name has it in the items too.
  await sidebar.getByRole('link', { name: 'Recipes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit this kind' }).click();
  await editor.getByRole('textbox', { name: 'Name of the choice' }).first().fill('Some day');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect.poll(() => file('Projects/paper-lantern')).toMatch(/^stage: Some day$/m);

  // Someone else changed the kinds while this was open: it says so, and the next Save goes on top.
  await sidebar.getByRole('link', { name: 'Recipes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit this kind' }).click();
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Dish');
  const now = (await (await page.request.get(`${srv.url}/api/kinds`)).json()) as { kinds: Array<{ id: string; plural: string }>; hash: string };
  const put = await page.request.put(`${srv.url}/api/kinds`, { data: { kinds: now.kinds.map((k) => (k.id === 'person' ? { ...k, plural: 'Friends' } : k)), baseHash: now.hash } });
  expect(put.ok()).toBe(true);
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByRole('alert')).toContainText('changed somewhere else');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect(sidebar.getByRole('link', { name: 'Friends' })).toBeVisible();

  await sidebar.getByRole('link', { name: 'Recipes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit this kind' }).click();
  await editor.getByRole('button', { name: 'Remove this kind' }).click();
  await editor.getByRole('button', { name: 'Remove Recipes' }).click();
  await expect(sidebar.getByRole('link', { name: 'Recipes' })).toBeHidden();
  await page.goto(`${srv.url}/k/note`);
  await expect(list(page).getByRole('link', { name: 'Paper lantern' })).toBeVisible();
  await page.goto(`${srv.url}/notes/${idOf('paper-lantern')}`);
  await expect(page.getByText('Paper lantern').first()).toBeVisible();
});
