// The search: over everything (⌘K), beside the page, and kept as a page.
import { expect, test, type Page } from '@playwright/test';
import { homeBaseLibrary, idOf } from './home-base.ts';
import { startCabinet, type ServerHandle } from './helpers.ts';

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;
test.beforeAll(async () => {
  lib = homeBaseLibrary();
  srv = await startCabinet(lib.dir);
});
test.afterAll(async () => {
  await srv.stop();
  lib.cleanup();
});

const field = (page: Page) => page.getByRole('combobox', { name: 'Search' });
const chosen = (page: Page) => page.getByRole('option', { selected: true });
const tabs = (page: Page) => page.getByTestId('tabs').getByRole('link');

async function search(page: Page, text: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(text);
}

test('⌘K finds by title first, shows what it found, and opens it where the keys say', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await search(page, 'lantern');
  await expect(page.getByRole('option').first()).toContainText('Paper lantern');
  await expect(chosen(page).locator('mark').first()).toHaveText('lantern');
  const preview = page.getByTestId('find-preview');
  await expect(preview.getByRole('heading', { name: 'Paper lantern' })).toBeVisible();
  await expect(preview).toContainText('Mina Okafor');
  await expect(preview).toContainText('split bamboo');

  await page.keyboard.press('Shift+Enter');
  await expect(page.getByTestId('palette')).toBeHidden();
  await expect(page.getByTestId('beside')).toBeVisible();
  await expect(page).toHaveURL(srv.url + '/library');

  await search(page, 'bread club');
  await expect(chosen(page)).toContainText('Neighborhood bread club');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page).toHaveURL(`${srv.url}/notes/${idOf('bread-club')}`);

  // A letter wrong, and ↵ before the answer is there.
  await search(page, 'turntabel');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${srv.url}/notes/${idOf('turntable')}`);
});

test('filters are finished with Tab, sit in the field and come off again', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await search(page, '#mak');
  await expect(chosen(page)).toContainText('making');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Remove #making' })).toBeVisible();
  await page.keyboard.type('status:pa');
  await expect(chosen(page)).toContainText('Parked');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option')).toHaveText([/^Turntable restoration/]);

  await page.keyboard.press('Backspace');
  await expect(page.getByRole('button', { name: 'Remove Parked' })).toBeHidden();
  await expect(page.getByRole('option', { name: /Paper lantern/ }).first()).toBeVisible();

  // Tab goes along the kinds, Escape clears and then closes.
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('palette').getByRole('button', { name: /^Projects/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('palette').getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  await expect(field(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toBeHidden();
});

test('it goes to days and places, and makes things', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await search(page, 'settings');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/settings');

  await search(page, '2026-12-24');
  await expect(chosen(page)).toContainText('December 24');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/day/2026-12-24');

  await search(page, 'new idea Bread by bicycle');
  await expect(chosen(page)).toContainText('New idea “Bread by bicycle”');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/notes\//);
  const { items } = (await (await page.request.get(srv.url + '/api/items?kind=idea')).json()) as { items: Array<{ title: string }> };
  expect(items.map((i) => i.title)).toContain('Bread by bicycle');

  await search(page, 'Oil the bench');
  await page.getByRole('option', { name: 'New task “Oil the bench”' }).click();
  await expect(page.getByText('Added to today’s tasks')).toBeVisible();

  await search(page, 'dark');
  await page.getByRole('option', { name: 'Switch to dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('a search can be pinned, and its page keeps itself up to date', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await search(page, '#audio kind:idea ');
  await page.getByRole('button', { name: 'Pin this search' }).click();
  await expect(page.getByRole('button', { name: 'Unpin this search' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.getByTestId('sidebar').getByRole('link', { name: 'Ideas tagged audio' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ideas tagged audio' })).toBeVisible();
  await expect(page.getByText('1 result', { exact: true })).toBeVisible();
  await page.request.post(srv.url + '/api/notes', { data: { title: 'Radio in the kitchen', kind: 'idea', tags: ['audio'] } });
  await expect(page.getByRole('option', { name: /Radio in the kitchen/ })).toBeVisible();
  await expect(page.getByText('2 results')).toBeVisible();

  // Typing here changes the address, and the old one still works.
  await field(page).fill('radio');
  await expect(page).toHaveURL(/\/find\?q=kind%3Aidea\+%23audio\+radio|\/find\?q=kind%3Aidea%20%23audio%20radio/);
  await page.goto(srv.url + '/search?q=lamp');
  await expect(page).toHaveURL(srv.url + '/find?q=lamp');
  await expect(page.getByRole('option').first()).toContainText(/lamp/i);
});

test('beside the page it stays while the page changes, and a result can be dragged into a note', async ({ page }) => {
  await page.goto(`${srv.url}/notes/${idOf('garden-bench')}`);
  await page.getByTestId('rail').getByRole('button', { name: 'Search beside' }).click();
  const beside = page.getByTestId('beside');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('sourdough');
  const hit = beside.getByRole('option', { name: /^Sourdough log/ });
  await hit.dragTo(page.locator('.sh-sheet .cm-content').getByText('Finished in September'));
  await expect.poll(async () => ((await (await page.request.get(`${srv.url}/api/items/${idOf('garden-bench')}`)).json()) as { item: { body: string } }).item.body).toContain('[[sourdough-log]]');

  await beside.getByRole('option').first().click();
  await expect(page).not.toHaveURL(new RegExp(idOf('garden-bench')));
  await expect(field(page)).toHaveValue('sourdough');

  // "Open a page beside" asks which one.
  await page.getByTestId('rail').getByRole('button', { name: 'Open a page beside' }).click();
  await page.getByRole('combobox', { name: 'Which page?' }).fill('mina');
  await beside.getByRole('option', { name: /Mina Okafor/ }).first().click();
  await expect(beside).toHaveAttribute('aria-label', 'Page beside');
});

test('on a phone it fills the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(srv.url + '/library');
  await page.getByRole('button', { name: 'Search', exact: true }).last().click();
  await field(page).fill('lantern');
  await expect(page.getByRole('option').first()).toContainText('Paper lantern');
  await expect(page.getByTestId('palette')).toHaveJSProperty('offsetWidth', 390);
  await expect(page.getByTestId('find-preview')).toBeHidden();
  await page.getByRole('option').first().click();
  await expect(page).toHaveURL(`${srv.url}/notes/${idOf('paper-lantern')}`);
  await expect(tabs(page)).toHaveCount(0);
});
