// The window around every page: the sidebar with its places, pins and kinds, the tabs, something beside, and the
// drawer on phones.
import { expect, test, type Page } from '@playwright/test';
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

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

const LANTERN = `item:${idOf('paper-lantern')}`;
const BREAD = `item:${idOf('bread-club')}`;

/** True when the page itself can scroll sideways. */
const scrollsSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const kinds = (page: Page) => page.getByTestId('kinds');
/** A thing's row under its kind. */
const project = (page: Page, name: string) => kinds(page).getByRole('link', { name, exact: true });
const tabs = (page: Page) => page.getByTestId('tabs').getByRole('tab');
const pins = (page: Page) => page.getByTestId('pins').getByRole('link');

test('the sidebar has the places, the pins and every kind with how many there are', async ({ page }) => {
  await page.goto(srv.url + '/');
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId('tabbar')).toBeHidden();

  const main = sidebar.getByRole('navigation', { name: 'Main' });
  await expect(main.getByRole('link')).toHaveText(['Home', 'Today', /^Tasks\d+$/, /^Inbox\d+$/, 'Library', 'Folders']);
  await expect(main.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  const today = await apiGet(srv.url, '/api/today');
  await expect(main.getByTestId('count-inbox')).toHaveText(String(today.inboxCount));
  await expect(sidebar.getByTestId('server-status')).toHaveAttribute('data-state', 'online');

  for (const [name, path] of [
    ['Library', '/library'],
    ['Folders', '/notes'],
    ['Today', '/today'],
  ] as const) {
    await main.getByRole('link', { name }).click();
    await expect(page).toHaveURL(srv.url + path);
    await expect(main.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current', 'page');
  }
  await sidebar.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(srv.url + '/settings');

  // Each kind has its own list, and opens to what is in it.
  const { counts } = (await apiGet(srv.url, '/api/kinds')) as { counts: Record<string, number> };
  await expect(kinds(page).getByTestId('count-kind:project')).toHaveText(String(counts.project));
  await expect(project(page, 'Paper lantern')).toBeVisible();
  await kinds(page).getByRole('button', { name: 'Hide Projects' }).click();
  await expect(project(page, 'Paper lantern')).toHaveCount(0);
  await page.reload();
  await expect(kinds(page).getByRole('button', { name: 'Show Projects' })).toBeAttached();
  await expect(project(page, 'Paper lantern')).toHaveCount(0);
  await kinds(page).getByRole('button', { name: 'Show Projects' }).click();
  await kinds(page).getByRole('link', { name: /^Projects/ }).click();
  await expect(page).toHaveURL(srv.url + '/k/project');

  // Old addresses still land somewhere.
  await page.goto(srv.url + '/projects');
  await expect(page).toHaveURL(srv.url + '/library');
  await page.goto(srv.url + '/search?q=lamp');
  await expect(page).toHaveURL(/\/(find|library)\?q=lamp$/);
});

test('tabs: a click opens here, ⌘-click and a middle click in a new one, and they stay', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(tabs(page)).toHaveText(['Home']);
  await project(page, 'Paper lantern').click();
  await expect(tabs(page)).toHaveText(['Paper lantern']);
  await expect(page).toHaveTitle('Paper lantern · Cabinet');

  await project(page, 'Neighborhood bread club').click({ modifiers: ['ControlOrMeta'] });
  await expect(tabs(page)).toHaveText(['Paper lantern', 'Neighborhood bread club']);
  await project(page, 'Reading corner').click({ button: 'middle' });
  await expect(tabs(page)).toHaveText(['Paper lantern', 'Neighborhood bread club', 'Reading corner']);
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');

  // What is open already is shown, not opened again.
  await project(page, 'Paper lantern').click();
  await expect(tabs(page)).toHaveCount(3);
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled();

  await page.reload();
  await expect(tabs(page)).toHaveText(['Paper lantern', 'Neighborhood bread club', 'Reading corner']);

  // Drag one to the front; a row from the sidebar becomes a tab where it is dropped.
  await tabs(page).nth(2).dragTo(tabs(page).nth(0), { targetPosition: { x: 4, y: 10 } });
  await expect(tabs(page)).toHaveText(['Reading corner', 'Paper lantern', 'Neighborhood bread club']);

  // Closing the one on screen moves to its neighbour; the last one goes back to Home.
  await tabs(page).nth(1).click({ button: 'middle' });
  await expect(tabs(page)).toHaveText(['Reading corner', 'Neighborhood bread club']);
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await tabs(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close the others' }).click();
  await expect(tabs(page)).toHaveText(['Neighborhood bread club']);
  await page.getByRole('button', { name: 'Close Neighborhood bread club' }).click();
  await expect(tabs(page)).toHaveText(['Home']);
  await expect(page).toHaveURL(srv.url + '/');
});

test('tabs with the keyboard: one stop, the arrows, Delete', async ({ page }) => {
  await page.goto(srv.url + '/');
  await project(page, 'Paper lantern').click({ modifiers: ['ControlOrMeta'] });
  await project(page, 'Reading corner').click({ modifiers: ['ControlOrMeta'] });
  await expect(tabs(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Back', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(tabs(page).nth(2)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tabs(page).nth(0)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(tabs(page)).toHaveText(['Home', 'Reading corner']);
  await expect(tabs(page).nth(0)).toBeFocused();
  await page.keyboard.press('Control+Tab');
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
});

test('pins: drag something there, order them, take one out', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(pins(page).first()).toBeVisible();
  const before = await pins(page).count();
  await project(page, 'Sourdough').dragTo(pins(page).first(), { targetPosition: { x: 20, y: 3 } });
  await expect(pins(page)).toHaveCount(before + 1);
  await expect(pins(page).first()).toHaveText('Sourdough');
  await pins(page).first().dragTo(pins(page).last(), { targetPosition: { x: 20, y: 24 } });
  await expect(pins(page).last()).toHaveText('Sourdough');
  await page.reload();
  await expect(pins(page).last()).toHaveText('Sourdough');

  await pins(page).last().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unpin' }).click();
  await expect(pins(page)).toHaveCount(before);
});

test('beside: ⇧-click opens it next to the page, and in full from there', async ({ page }) => {
  await page.goto(srv.url + '/');
  await project(page, 'Paper lantern').click();
  await project(page, 'Neighborhood bread club').click({ modifiers: ['Shift'] });
  const beside = page.getByTestId('beside');
  await expect(beside).toBeVisible();
  await expect(tabs(page)).toHaveText(['Paper lantern']);

  const wide = (await beside.boundingBox())!.width;
  await page.getByTestId('beside-resize').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await beside.boundingBox())!.width).toBeGreaterThan(wide + 10);

  await beside.getByRole('button', { name: 'Open in full' }).click();
  await expect(beside).toHaveCount(0);
  await expect(page.getByTestId('tabs').locator(`[data-ref="${BREAD}"]`)).toHaveAttribute('data-active', 'true');

  // The tools use the same place. What is open in the main sheet can't be there as well.
  const rail = page.getByTestId('rail');
  await rail.getByRole('button', { name: 'What links here' }).click();
  await expect(beside).toHaveAttribute('data-tool', 'links');
  await rail.getByRole('button', { name: 'What links here' }).click();
  await expect(beside).toHaveCount(0);
  await project(page, 'Paper lantern').click({ modifiers: ['Shift'] });
  await expect(beside).toBeVisible();
  await project(page, 'Paper lantern').click();
  await expect(beside).toHaveCount(0);
  await expect(page.getByTestId('tabs').locator(`[data-ref="${LANTERN}"]`)).toHaveAttribute('data-active', 'true');
});

const widthOf = async (page: Page) => Math.round((await page.getByTestId('sidebar').boundingBox())?.width ?? 0);
const drag = async (page: Page, to: number) => {
  const h = (await page.getByTestId('sidebar-resize').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, 500);
  await page.mouse.down();
  await page.mouse.move(to, 500, { steps: 8 });
  await page.mouse.up();
};

test('the sidebar hides and comes back, and stays that way after a reload', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.getByRole('button', { name: 'Hide sidebar' }).click();
  await expect(page.getByTestId('sidebar')).toBeHidden();
  await page.reload();
  await expect(page.getByTestId('sidebar')).toBeHidden();
  // New and search stay at hand.
  const top = page.getByRole('banner');
  await expect(top.getByRole('button', { name: 'New', exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);

  await top.getByRole('button', { name: 'Show sidebar' }).click();
  await expect.poll(() => widthOf(page)).toBe(226);
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(page.getByTestId('sidebar')).toBeHidden();
  await page.keyboard.press('ControlOrMeta+\\');
  await expect.poll(() => widthOf(page)).toBe(226);
});

test('dragging the sidebar’s edge resizes it, and hides it when it gets too narrow', async ({ page }) => {
  await page.goto(srv.url + '/');
  await drag(page, 300);
  await expect.poll(() => widthOf(page)).toBeGreaterThan(290);
  const wide = await widthOf(page);
  await drag(page, 20);
  await expect(page.getByTestId('sidebar')).toBeHidden();
  // The button brings back the width from before the drag.
  await page.getByRole('button', { name: 'Show sidebar' }).click();
  await expect.poll(() => widthOf(page)).toBe(wide);
  await page.reload();
  await expect.poll(() => widthOf(page)).toBe(wide);

  const edge = page.getByTestId('sidebar-resize');
  await edge.dblclick();
  await expect.poll(() => widthOf(page)).toBe(226);
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => widthOf(page)).toBe(242);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sidebar')).toBeHidden();
});

test('the tools on the right can be hidden', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.getByRole('button', { name: 'Hide tools' }).click();
  await expect(page.getByTestId('rail')).toBeHidden();
  await page.reload();
  await expect(page.getByTestId('rail')).toBeHidden();
  await page.getByRole('button', { name: 'Show tools' }).click();
  await expect(page.getByTestId('rail')).toBeVisible();
});

test('keyboard: entries are real links with a visible focus ring', async ({ page }) => {
  await page.goto(srv.url + '/');
  const home = page.getByTestId('sidebar').getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' });
  const today = page.getByTestId('sidebar').getByRole('link', { name: 'Today', exact: true });
  await expect(today).toHaveAttribute('href', '/today');
  await page.getByTestId('sidebar-search').focus();
  await page.keyboard.press('Tab');
  await expect(home).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(today).toBeFocused();
  const outline = await today.evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth);
  expect(outline).toBe('solid 2px');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(srv.url + '/today');
});

test.describe('phones', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('places along the bottom, and the sidebar as a drawer', async ({ page }) => {
    // Hidden on a big screen doesn't mean gone here.
    await page.addInitScript(() => localStorage.setItem('cabinet.sidebar.open', '0'));
    await page.goto(srv.url + '/');
    const bar = page.getByTestId('tabbar');
    const sidebar = page.getByTestId('sidebar');
    await expect(bar).toBeVisible();
    await expect(sidebar).toBeHidden();
    await expect(page.getByTestId('tabs')).toBeHidden();
    await bar.getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(srv.url + '/library');

    await bar.getByRole('button', { name: /^More/ }).click();
    await expect(sidebar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sidebar).toBeHidden();
    await bar.getByRole('button', { name: /^More/ }).click();
    await project(page, 'Paper lantern').click();
    await expect(sidebar).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/notes/${idOf('paper-lantern')}$`));

    await bar.getByRole('button', { name: /^More/ }).click();
    await sidebar.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(srv.url + '/settings');

    for (const path of ['/', '/library', '/canvases', '/profile', '/chat', '/settings', '/settings/capture', '/graph']) {
      await page.goto(srv.url + path);
      await expect(bar).toBeVisible();
      expect(await scrollsSideways(page), `sideways scroll on ${path}`).toBe(false);
    }
  });
});
