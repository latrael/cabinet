import { expect, test } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

// The native Mac app (apps/mac) loads the web UI with `CabinetMac/<version>` in its
// user agent and drives it through `window.cabinetMac.command()`.

// Mirrors the declaration in apps/web/src/lib/platform.ts (a separate TS project).
declare global {
  interface Window {
    cabinetMac?: { version: string; command: (name: 'capture' | 'palette' | 'search' | 'settings') => void };
  }
}

const PORT = 4797;
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CabinetMac/0.1.0';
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

  test('menu commands open capture, the palette, search and settings', async ({ page }) => {
    await page.evaluate(() => window.cabinetMac!.command('capture'));
    await expect(page.getByText('Save to your cabinet')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.cabinetMac!.command('palette'));
    await expect(page.getByPlaceholder('Search, paste a link, or type a command')).toBeVisible();

    await page.evaluate(() => window.cabinetMac!.command('settings'));
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByPlaceholder('Search, paste a link, or type a command')).toBeHidden();

    await page.evaluate(() => window.cabinetMac!.command('search'));
    await expect(page).toHaveURL(/\/search$/);
  });

  test('⌘K handled by the page is not undone by the menu echo', async ({ page }) => {
    await page.keyboard.press('Meta+k');
    const palette = page.getByPlaceholder('Search, paste a link, or type a command');
    await expect(palette).toBeVisible();
    // ⌘K again closes it; if the app's menu item also fires for the same key press,
    // that echo must not reopen it.
    await page.keyboard.press('Meta+k');
    await page.evaluate(() => window.cabinetMac!.command('palette'));
    await expect(palette).toBeHidden();
  });
});
