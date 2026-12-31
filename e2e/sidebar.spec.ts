import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { apiGet, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

const SHOTS = process.env.CABINET_SIDEBAR_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: join(SHOTS, name) });
};

/** True when the page itself can scroll sideways. */
const scrollsSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

test('the sidebar lists the five places, then Settings and the server status', async ({ page }) => {
  await page.goto(srv.url + '/');
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId('tabbar')).toBeHidden();

  const main = sidebar.getByRole('navigation', { name: 'Main' });
  await expect(main.getByRole('link')).toHaveText([/^Today/, 'Library', 'Notes', 'Canvas', 'Profile']);
  await expect(main.getByRole('link', { name: /^Today/ })).toHaveAttribute('aria-current', 'page');
  const today = await apiGet(srv.url, '/api/today');
  if (today.inboxCount > 0) await expect(main.getByTestId('today-count')).toHaveText(String(today.inboxCount));
  await expect(sidebar.getByTestId('server-status')).toContainText('Home server · online');
  await shot(page, 'sidebar-desktop.png');

  for (const [name, path] of [
    ['Library', '/library'],
    ['Notes', '/notes'],
    ['Canvas', '/canvases'],
    ['Profile', '/profile'],
  ] as const) {
    await main.getByRole('link', { name }).click();
    await expect(page).toHaveURL(srv.url + path);
    await expect(main.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('link', { name: /^Today/ })).not.toHaveAttribute('aria-current', 'page');
  }
  const more = sidebar.getByRole('navigation', { name: 'More' });
  await more.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(srv.url + '/settings');
  await expect(more.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');

  // Removed pages: none in the sidebar, old addresses land on their replacements.
  await expect(sidebar.getByRole('link', { name: /Projects|Collections|Inbox|Graph/ })).toHaveCount(0);
  await page.goto(srv.url + '/inbox');
  await expect(page).toHaveURL(srv.url + '/');
  await page.goto(srv.url + '/projects');
  await expect(page).toHaveURL(srv.url + '/library');
  await page.goto(srv.url + '/search?q=lamp');
  await expect(page).toHaveURL(srv.url + '/library?q=lamp');
  await expect(page.getByTestId('search-results')).toContainText(/lamp/i);
});

test('the search field and ⌘K open the command palette; it searches the library', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.getByTestId('sidebar-search').click();
  const cmd = page.getByRole('textbox', { name: 'Command' });
  await expect(cmd).toBeFocused();
  await cmd.fill('lamp');
  await page.getByRole('option', { name: /Search for “lamp”/ }).click();
  await expect(page).toHaveURL(/\/library\?q=lamp/);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('textbox', { name: 'Command' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Command' }).fill('go to');
  await expect(page.getByRole('option', { name: /^Go to/ })).toHaveText(['Go to today', 'Go to library', 'Go to notes', 'Go to canvases', 'Go to profile']);
  await page.keyboard.press('Escape');
});

test('keyboard: entries are real links with a visible focus ring', async ({ page }) => {
  await page.goto(srv.url + '/');
  const library = page.getByTestId('sidebar').getByRole('link', { name: 'Library' });
  await expect(library).toHaveAttribute('href', '/library');
  await page.getByTestId('sidebar-search').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(library).toBeFocused();
  const outline = await library.evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth);
  expect(outline).toBe('solid 2px');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/library');
});

const widthOf = async (page: Page) => Math.round((await page.getByTestId('sidebar').boundingBox())!.width);
const drag = async (page: Page, to: number) => {
  const h = (await page.getByTestId('sidebar-resize').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, 500);
  await page.mouse.down();
  await page.mouse.move(to, 500, { steps: 8 });
  await page.mouse.up();
};

test('the sidebar folds to its icons and comes back, and stays that way after a reload', async ({ page }) => {
  await page.goto(srv.url + '/');
  const sidebar = page.getByTestId('sidebar');
  await sidebar.getByRole('button', { name: 'Fold sidebar' }).click();
  await expect.poll(() => widthOf(page)).toBe(56);
  await expect(sidebar.getByText('Cabinet', { exact: true })).toBeHidden();
  await shot(page, 'sidebar-folded.png');

  // Still the same links by name, with a tooltip each.
  const library = sidebar.getByRole('link', { name: 'Library' });
  await expect(library).toHaveAttribute('title', 'Library');
  await library.click();
  await expect(page).toHaveURL(srv.url + '/library');
  await page.reload();
  await expect.poll(() => widthOf(page)).toBe(56);
  expect(await scrollsSideways(page)).toBe(false);

  await sidebar.getByRole('button', { name: 'Open sidebar' }).click();
  await expect.poll(() => widthOf(page)).toBe(220);
  await page.keyboard.press('ControlOrMeta+\\');
  await expect.poll(() => widthOf(page)).toBe(56);
  await page.keyboard.press('ControlOrMeta+\\');
  await expect.poll(() => widthOf(page)).toBe(220);
});

test('dragging the sidebar’s edge resizes it, folds it, and opens it again', async ({ page }) => {
  await page.goto(srv.url + '/');
  await drag(page, 300);
  await expect.poll(() => widthOf(page)).toBeGreaterThan(295);
  const wide = await widthOf(page);
  await drag(page, 20);
  await expect.poll(() => widthOf(page)).toBe(56);
  // The button brings back the width from before the drag.
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  await expect.poll(() => widthOf(page)).toBe(wide);
  await page.reload();
  await expect.poll(() => widthOf(page)).toBe(wide);
  await drag(page, 20);
  await drag(page, 250);
  await expect.poll(() => widthOf(page)).toBeGreaterThan(245);

  const edge = page.getByTestId('sidebar-resize');
  await edge.dblclick();
  await expect.poll(() => widthOf(page)).toBe(220);
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => widthOf(page)).toBe(236);
  await page.keyboard.press('Enter');
  await expect.poll(() => widthOf(page)).toBe(56);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => widthOf(page)).toBe(236);
});

test.describe('narrow screens', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a bottom tab bar replaces the sidebar, with no sideways scrolling', async ({ page }) => {
    await page.goto(srv.url + '/');
    const tabs = page.getByTestId('tabbar');
    await expect(tabs).toBeVisible();
    await expect(page.getByTestId('sidebar')).toBeHidden();
    await shot(page, 'tabbar-phone.png');
    await tabs.getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(srv.url + '/library');
    // Settings and search sit in the slim header.
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(srv.url + '/settings');

    for (const path of ['/', '/library', '/canvases', '/profile', '/chat', '/settings']) {
      await page.goto(srv.url + path);
      await expect(tabs).toBeVisible();
      expect(await scrollsSideways(page), `sideways scroll on ${path}`).toBe(false);
    }
  });
});
