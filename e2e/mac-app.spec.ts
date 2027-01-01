import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

// The native Mac app (apps/mac) loads the web UI with `CabinetMac/<version>` in its user agent, drives it
// through `window.cabinetMac.command()`, and lets the page say where its window can be dragged.

// Mirrors the declaration in apps/web/src/lib/platform.ts (a separate TS project).
type Command = 'capture' | 'palette' | 'search' | 'settings' | 'new-note' | 'close-tab' | 'home' | 'today' | 'new-tab' | 'toggle-sidebar';
declare global {
  interface Window {
    cabinetMac?: { version: string; command: (name: Command) => boolean | void; window: (state: { fullScreen: boolean; zoom: number }) => void };
    /** What the page asked of the window, kept by the stand-in for the app's handler. */
    asked?: string[];
  }
}

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CabinetMac/0.1.0';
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

test('a normal browser gets no Mac app hooks', async ({ page }) => {
  await blockInternet(page);
  await page.goto(srv.url);
  await expect(page.getByRole('link', { name: 'Library' }).first()).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/cabinet-mac/);
  expect(await page.evaluate(() => typeof window.cabinetMac)).toBe('undefined');
});

test.describe('inside the Mac app', () => {
  test.use({ userAgent: MAC_UA });

  test.beforeEach(async ({ page }) => {
    await blockInternet(page);
    await page.goto(srv.url);
    await expect(page.getByRole('link', { name: 'Library' }).first()).toBeVisible();
  });

  test('tags <html> and exposes the bridge', async ({ page }) => {
    await expect(page.locator('html')).toHaveClass(/\bcabinet-mac\b/);
    expect(await page.evaluate(() => window.cabinetMac?.version)).toBe('0.1.0');
  });

  test('menu commands open capture, the search and settings', async ({ page }) => {
    await page.evaluate(() => window.cabinetMac!.command('capture'));
    await expect(page.getByText('Save to your cabinet')).toBeVisible();
    await page.keyboard.press('Escape');

    const search = page.getByRole('dialog');
    await page.evaluate(() => window.cabinetMac!.command('palette'));
    await expect(search).toBeVisible();

    await page.evaluate(() => window.cabinetMac!.command('settings'));
    await expect(page).toHaveURL(/\/settings$/);
    await expect(search).toBeHidden();

    // ⌘F: the search over everything, or the field of a page that has one.
    await page.evaluate(() => window.cabinetMac!.command('search'));
    await expect(search).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await page.goto(srv.url + '/library');
    await expect(page.locator('.library-tile').first()).toBeVisible();
    await page.evaluate(() => window.cabinetMac!.command('search'));
    await expect(page.getByTestId('search-input')).toBeFocused();
    await expect(search).toBeHidden();
  });

  test('Home, Today, New Tab and Toggle Sidebar', async ({ page }) => {
    await page.evaluate(() => window.cabinetMac!.command('today'));
    await expect(page).toHaveURL(/\/today$/);
    await page.evaluate(() => window.cabinetMac!.command('home'));
    await expect(page).toHaveURL(srv.url + '/');

    const sidebar = page.getByTestId('sidebar');
    expect(await page.evaluate(() => window.cabinetMac!.command('toggle-sidebar'))).toBe(true);
    await expect(sidebar).toBeHidden();
    expect(await page.evaluate(() => window.cabinetMac!.command('toggle-sidebar'))).toBe(true);
    await expect(sidebar).toBeVisible();

    await page.evaluate(() => window.cabinetMac!.command('new-tab'));
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('New Note opens one from anywhere; Close closes tabs, then leaves the window to the app', async ({ page }) => {
    const tabs = page.getByTestId('tabs').getByRole('tab');
    await expect(tabs).toHaveCount(1);
    const title = page.locator('.nt-pane:not([hidden])').getByTestId('item-title');
    for (const open of [2, 3]) {
      await page.evaluate(() => window.cabinetMac!.command('new-note'));
      await expect(tabs).toHaveCount(open);
      await expect(title).toBeFocused();
    }
    for (const left of [2, 1]) {
      expect(await page.evaluate(() => window.cabinetMac!.command('close-tab'))).toBe(true);
      await expect(tabs).toHaveCount(left);
    }
    await expect(page).toHaveURL(srv.url + '/');
    expect(await page.evaluate(() => window.cabinetMac!.command('close-tab'))).toBe(false);
  });

  test('⌘F with the cursor in a note finds text in it', async ({ page }) => {
    await page.evaluate(() => window.cabinetMac!.command('new-note'));
    const pane = page.locator('.nt-pane:not([hidden])');
    await expect(pane.getByTestId('item-title')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.type('supply and demand');
    await page.evaluate(() => window.cabinetMac!.command('search'));
    await expect(pane.locator('.cm-search')).toBeVisible();
    await expect(page).toHaveURL(/\/notes\//);
  });

  test('⌘K handled by the page is not undone by the menu echo', async ({ page }) => {
    await page.keyboard.press('Meta+k');
    const search = page.getByRole('dialog');
    await expect(search).toBeVisible();
    // ⌘K again closes it; if the app's menu item also fires for the same key press,
    // that echo must not reopen it.
    await page.keyboard.press('Meta+k');
    await page.evaluate(() => window.cabinetMac!.command('palette'));
    await expect(search).toBeHidden();
  });

  test('an app that has no handler for it keeps its own strip along the top', async ({ page }) => {
    await expect(page.locator('html')).not.toHaveClass(/cabinet-drag/);
  });
});

test.describe('the window of the Mac app', () => {
  test.use({ userAgent: MAC_UA });

  const asked = (page: Page) => page.evaluate(() => window.asked!);
  /** The empty part of the bar above the sheet, right of the tabs. */
  const emptyBar = async (page: Page) => {
    const bar = (await page.locator('.sh-top').boundingBox())!;
    const last = (await page.getByTestId('tabs').getByRole('tab').last().boundingBox())!;
    return { x: last.x + last.width + 160, y: bar.y + bar.height / 2 };
  };

  test.beforeEach(async ({ page }) => {
    await blockInternet(page);
    await page.addInitScript(() => {
      window.asked = [];
      const cabinetDrag = { postMessage: (m: string) => void window.asked!.push(m) };
      Object.defineProperty(window, 'webkit', { value: { messageHandlers: { cabinetDrag } } });
    });
    await page.goto(srv.url);
    await expect(page.getByTestId('tabs').getByRole('tab')).toHaveCount(1);
    await expect.poll(async () => (await asked(page)).at(-1)).toBe('ready');
    await page.evaluate(() => void (window.asked = []));
  });

  test('the page says it can be dragged, and where it is pressed to do that', async ({ page }) => {
    await expect(page.locator('html')).toHaveClass(/\bcabinet-drag\b/);

    const { x, y } = await emptyBar(page);
    await page.mouse.click(x, y);
    expect(await asked(page)).toEqual(['drag']);
    await page.mouse.dblclick(x, y);
    expect(await asked(page)).toEqual(['drag', 'drag', 'double-click']);
    await page.mouse.click(x, y, { button: 'right' });
    expect(await asked(page)).toHaveLength(3);
  });

  test('tabs and buttons in the bar are pressed, not dragged', async ({ page }) => {
    await page.getByTestId('kinds').getByRole('link').first().click({ modifiers: ['ControlOrMeta'] });
    await expect(page.getByTestId('tabs').getByRole('tab')).toHaveCount(2);
    await page.getByTestId('tabs').getByRole('tab').first().click();
    await expect(page.getByTestId('tabs').getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Hide sidebar' }).click();
    await expect(page.getByTestId('sidebar')).toBeHidden();
    expect(await asked(page)).toEqual([]);
  });

  test('the three buttons have their room, except in full screen, and it follows the zoom', async ({ page }) => {
    // The sidebar's top holds them; with it hidden, the bar does.
    const start = () => page.locator('.sh-side-top > :first-child').evaluate((el) => el.getBoundingClientRect().left);
    const normal = await start();
    expect(normal).toBeGreaterThan(60);
    await page.evaluate(() => window.cabinetMac!.window({ fullScreen: true, zoom: 1 }));
    await expect.poll(start).toBeLessThan(40);
    await page.evaluate(() => window.cabinetMac!.window({ fullScreen: false, zoom: 2 }));
    // Zoomed to twice the size, half as many of the page's pixels make the same room.
    await expect.poll(start).toBeLessThan(normal);
    expect(await start()).toBeGreaterThan(30);
  });
});
