import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { apiGet, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

const PORT = 4797;
let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir, PORT);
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
  await page.waitForTimeout(300); // let the drawer finish sliding in
  await page.screenshot({ path: join(SHOTS, name) });
};

/** True when the page itself can scroll sideways. */
const scrollsSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

const post = (path: string, json: unknown) => fetch(srv.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }).then((r) => r.json());

test('the sidebar replaces the top nav: main links, counts, and the current route', async ({ page }) => {
  await page.goto(srv.url + '/');
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId('sidebar-menu')).toBeHidden();

  const main = sidebar.getByRole('navigation', { name: 'Main' });
  const home = await apiGet(srv.url, '/api/home');
  await expect(main.getByRole('link', { name: /^Home/ })).toHaveAttribute('aria-current', 'page');
  if (home.counts.inbox > 0) await expect(main.getByRole('link', { name: /^Inbox/ })).toContainText(String(home.counts.inbox));
  const libraryCount = home.counts.total - (home.counts.project ?? 0) - (home.counts.collection ?? 0);
  await expect(main.getByRole('link', { name: /^Library/ })).toContainText(String(libraryCount));
  await shot(page, 'sidebar-desktop.png');

  for (const [name, path] of [
    ['Inbox', '/inbox'],
    ['Library', '/library'],
    ['Ask', '/chat'],
  ] as const) {
    await main.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(srv.url + path);
    await expect(main.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('link', { name: /^Home/ })).not.toHaveAttribute('aria-current', 'page');
  }
  const more = sidebar.getByRole('navigation', { name: 'More' });
  await more.getByRole('link', { name: 'Graph' }).click();
  await expect(page).toHaveURL(srv.url + '/graph');
  await more.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(srv.url + '/settings');
  await expect(more.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');

  // Section titles lead to the index pages
  await sidebar.getByRole('link', { name: 'Projects', exact: true }).click();
  await expect(page).toHaveURL(srv.url + '/projects');
  await sidebar.getByRole('link', { name: 'Collections', exact: true }).click();
  await expect(page).toHaveURL(srv.url + '/collections');
});

test('the search field and ⌘K open the command palette; Search stays reachable', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.getByTestId('sidebar-search').click();
  const cmd = page.getByRole('textbox', { name: 'Command' });
  await expect(cmd).toBeFocused();
  await cmd.fill('lamp');
  await page.getByRole('option', { name: /Search for “lamp”/ }).click();
  await expect(page).toHaveURL(/\/search\?q=lamp/);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('textbox', { name: 'Command' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('projects show cover, count and paused state; the open project is highlighted', async ({ page }) => {
  const { items } = await apiGet(srv.url, '/api/items?type=project&materialCount=1');
  const reading = items.find((p: any) => p.slug === 'reading-corner');
  await page.goto(srv.url + '/');
  const projects = page.getByTestId('sidebar-projects');
  const link = projects.locator('[data-project="reading-corner"]');
  await expect(link).toContainText('Reading corner');
  await expect(link).toContainText(String(reading.materialCount));
  await expect(link.locator('img')).toHaveCount(1);
  const paused = projects.locator('[data-project="sourdough"]');
  await expect(paused).toHaveAttribute('data-paused', 'true');
  await expect(paused).toContainText('paused');
  // Active projects come before paused ones
  const order = await projects.locator('[data-project]').evaluateAll((els) => els.map((e) => e.getAttribute('data-project')));
  expect(order.indexOf('sourdough')).toBe(order.length - 1);

  await link.click();
  await expect(page.getByTestId('item-title')).toHaveValue('Reading corner');
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(projects.locator('[data-project="listening-rooms-essay"]')).not.toHaveAttribute('aria-current', 'page');

  // The collections list
  const collections = page.getByTestId('sidebar-collections');
  await expect(collections.getByRole('link', { name: 'Warm light' })).toBeVisible();
  await collections.getByRole('link', { name: 'Warm light' }).click();
  await expect(page).toHaveURL(srv.url + '/collections/' + encodeURIComponent('Warm light'));
  await expect(collections.getByRole('link', { name: 'Warm light' })).toHaveAttribute('aria-current', 'page');

  // + opens the new-project form
  await page.getByTestId('sidebar-new-project').click();
  await expect(page.getByRole('button', { name: 'Create project' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('projects and collections update live from server events', async ({ page }) => {
  await page.goto(srv.url + '/inbox');
  const projects = page.getByTestId('sidebar-projects');
  await expect(projects.locator('[data-project]').first()).toBeVisible();
  await post('/api/items', { type: 'project', title: 'Garden shed shelves' });
  await expect(projects.getByRole('link', { name: /Garden shed shelves/ })).toBeVisible({ timeout: 6000 });

  const collections = page.getByTestId('sidebar-collections');
  await post('/api/items', { type: 'note', title: 'Shed paint colours', collections: ['Outbuildings'] });
  await expect(collections.getByRole('link', { name: 'Outbuildings' })).toBeVisible({ timeout: 6000 });
});

test('collapses to a rail on desktop and remembers it', async ({ page }) => {
  await page.goto(srv.url + '/');
  const sidebar = page.getByTestId('sidebar');
  const wide = (await sidebar.boundingBox())!.width;
  await page.getByTestId('sidebar-collapse').click();
  await expect(sidebar).toHaveAttribute('data-collapsed', '');
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(wide / 2);
  // Labels are visually hidden in the rail
  const label = sidebar.getByRole('link', { name: /^Home/ }).locator('.sb-label');
  expect((await label.boundingBox())!.width).toBeLessThanOrEqual(1);
  // Links keep their names and still work
  await sidebar.getByRole('link', { name: /^Library/ }).click();
  await expect(page).toHaveURL(srv.url + '/library');
  await shot(page, 'sidebar-collapsed.png');

  await page.reload();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-collapsed', '');
  await page.getByTestId('sidebar-collapse').click();
  await expect(page.getByTestId('sidebar')).not.toHaveAttribute('data-collapsed');
  await page.reload();
  await expect(page.getByTestId('sidebar')).not.toHaveAttribute('data-collapsed');
});

test('keyboard: entries are real links with a visible focus ring', async ({ page }) => {
  await page.goto(srv.url + '/');
  const inbox = page.getByTestId('sidebar').getByRole('link', { name: /^Inbox/ });
  await expect(inbox).toHaveAttribute('href', '/inbox');
  // Tab from the Search field into the Main links
  await page.getByTestId('sidebar-search').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(inbox).toBeFocused();
  const outline = await inbox.evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth);
  expect(outline).toBe('solid 2px');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/inbox');
});

test.describe('narrow screens', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sidebar becomes a drawer behind a menu button, with no sideways scrolling', async ({ page }) => {
    await page.goto(srv.url + '/');
    const sidebar = page.getByTestId('sidebar');
    const menu = page.getByTestId('sidebar-menu');
    await expect(menu).toBeVisible();
    await expect(sidebar).toBeHidden();
    expect(await scrollsSideways(page)).toBe(false);

    await menu.click();
    await expect(sidebar).toBeVisible();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await shot(page, 'sidebar-drawer.png');
    await sidebar.getByRole('link', { name: /^Library/ }).click();
    await expect(page).toHaveURL(srv.url + '/library');
    await expect(sidebar).toBeHidden();

    // Escape closes it too
    await menu.click();
    await expect(sidebar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sidebar).toBeHidden();
    await expect(menu).toBeFocused();

    // Projects are one tap away
    await menu.click();
    await sidebar.locator('[data-project="reading-corner"]').click();
    await expect(page.getByTestId('item-title')).toHaveValue('Reading corner');
    await expect(sidebar).toBeHidden();

    for (const path of ['/', '/inbox', '/library', '/projects', '/collections', '/search', '/chat', '/graph', '/settings']) {
      await page.goto(srv.url + path);
      await expect(menu).toBeVisible();
      expect(await scrollsSideways(page), `sideways scroll on ${path}`).toBe(false);
    }
  });
});
