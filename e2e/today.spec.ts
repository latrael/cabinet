// Today (PRD §6): the capture bar, new captures with their connections, Keep / Archive /
// Add a thought, the empty state, "seen", and the phone layout. No AI model in tests:
// connections come from `## Related` lines written by hand.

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

test.beforeEach(async ({ page }) => blockInternet(page));

const send = (method: string, path: string, json?: unknown) =>
  fetch(srv.url + path, { method, headers: json === undefined ? {} : { 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.json();
  });

const card = (page: Page, title: string) => page.getByTestId('today-card').filter({ hasText: title });

test('new captures show on Today with their connections; the sidebar counts them', async ({ page }) => {
  const rooms = (await apiGet(srv.url, '/api/items/japanese-listening-rooms')).item;
  await send('POST', '/api/items', {
    type: 'text',
    title: 'Quiet rooms for listening',
    status: 'inbox',
    body: `A short piece on rooms built for listening.\n\n## Related\n- [[${rooms.slug}]]: the same idea, from Japan\n`,
  });

  await page.goto(srv.url + '/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Good (morning|afternoon|evening)$/);
  const c = card(page, 'Quiet rooms for listening');
  await expect(c).toBeVisible();
  await expect(c.getByTestId('connects-to')).toContainText(rooms.title);
  await expect(c.getByTestId('connects-to')).toContainText('the same idea, from Japan');

  const today = await apiGet(srv.url, '/api/today');
  expect(today.inboxCount).toBeGreaterThan(0);
  const main = page.getByTestId('sidebar').getByRole('navigation', { name: 'Main' });
  await expect(main.getByRole('link', { name: /^Today/ })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByTestId('today-count')).toHaveText(String(today.inboxCount));
  await expect(page.getByTestId('server-status')).toContainText('Home server · online');

  // A connection opens the item.
  await c.getByTestId('connects-to').getByRole('link', { name: new RegExp(rooms.title) }).click();
  await expect(page.getByTestId('item-title')).toHaveValue(rooms.title);
});

test('the capture bar saves a link or a thought with Enter, no questions asked', async ({ page }) => {
  await page.goto(srv.url + '/');
  const bar = page.getByTestId('capture-bar');
  await bar.getByRole('textbox', { name: 'Capture' }).fill('Window seats want a reading lamp at shoulder height');
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: 'Saved' })).toBeVisible();
  await expect(bar.getByRole('textbox', { name: 'Capture' })).toHaveValue('');
  await expect(card(page, 'Window seats want a reading lamp')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('capture-sheet')).toHaveCount(0);
});

test('Keep and Archive file a card away at once; Add a thought appends to its notes', async ({ page }) => {
  await send('POST', '/api/items', { type: 'text', title: 'Linen shades soften light', status: 'inbox', body: 'Linen diffuses more than paper.\n' });
  await send('POST', '/api/items', { type: 'text', title: 'A note to throw away', status: 'inbox', body: 'Not needed.\n' });
  await page.goto(srv.url + '/');

  const linen = card(page, 'Linen shades soften light');
  await linen.getByRole('button', { name: 'Add a thought' }).click();
  await linen.getByRole('textbox', { name: 'Your thought' }).fill('Try a linen drum shade on the floor lamp.');
  await linen.getByRole('button', { name: 'Add to notes' }).click();
  await expect(page.getByRole('status')).toContainText('Added your thought');
  const id = (await apiGet(srv.url, '/api/search?mode=keyword&q=' + encodeURIComponent('Linen shades soften'))).hits[0].item.id;
  await expect.poll(async () => (await fetch(`${srv.url}/api/items/${id}/raw`)).text()).toContain('Try a linen drum shade on the floor lamp.');
  // Adding a thought does not take it out of the inbox.
  expect((await apiGet(srv.url, `/api/items/${id}`)).item.status).toBe('inbox');

  const before = (await apiGet(srv.url, '/api/today')).inboxCount;
  await linen.getByRole('button', { name: /^Keep/ }).click();
  await expect(linen).toHaveCount(0);
  await expect.poll(async () => (await apiGet(srv.url, `/api/items/${id}`)).item.status).toBe('library');

  const trash = card(page, 'A note to throw away');
  await trash.getByRole('button', { name: /^Archive/ }).click();
  await expect(trash).toHaveCount(0);
  await expect.poll(async () => (await apiGet(srv.url, '/api/today')).inboxCount).toBe(before - 2);
  await expect(page.getByTestId('sidebar').getByTestId('today-count')).toHaveText(String(before - 2));
});

test('Today counts as seen once you have looked at it and leave', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(page.getByTestId('today-lede')).not.toHaveText(/^\s*$/);
  const before = (await apiGet(srv.url, '/api/today')).since;
  // The cards stay while you look.
  await page.waitForTimeout(3500);
  const count = await page.getByTestId('today-card').count();
  expect(count).toBeGreaterThan(0);
  await page.getByTestId('sidebar').getByRole('link', { name: /^Library/ }).click();
  await expect(page).toHaveURL(/\/library/);
  await expect.poll(async () => (await apiGet(srv.url, '/api/today')).since).not.toBe(before);
});

test('with nothing waiting, Today says so', async ({ page }) => {
  const today = await apiGet(srv.url, '/api/today');
  for (const t of today.items) await send('POST', `/api/items/${t.item.id}/status`, { status: 'library' });
  await page.goto(srv.url + '/');
  await expect(page.getByTestId('today-empty')).toContainText('All caught up');
  await expect(page.getByTestId('today-empty')).toContainText('Share something from your phone and it shows up here.');
  await expect(page.getByTestId('sidebar').getByTestId('today-count')).toHaveCount(0);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a bottom tab bar replaces the sidebar, with no sideways scrolling', async ({ page }) => {
    await page.goto(srv.url + '/');
    const tabs = page.getByTestId('tabbar');
    await expect(tabs).toBeVisible();
    await expect(page.getByTestId('sidebar')).toBeHidden();
    await expect(tabs.getByRole('link')).toHaveText(['Today', 'Library', 'Notes', 'Canvas', 'Profile']);
    for (const [name, path] of [
      ['Library', '/library'],
      ['Canvas', '/canvases'],
      ['Profile', '/profile'],
      ['Today', '/'],
    ] as const) {
      await tabs.getByRole('link', { name }).click();
      await expect(page).toHaveURL(new RegExp(`${path.replace('/', '\\/')}$`));
      await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1), `sideways scroll on ${path}`).toBe(false);
    }
  });
});

test('the app can be added to the Home Screen', async ({ page }) => {
  await page.goto(srv.url + '/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/apple-touch-icon.png');
  const res = await fetch(srv.url + '/manifest.webmanifest');
  expect(res.ok).toBe(true);
  expect(res.headers.get('content-type')).toContain('manifest+json');
  const manifest = await res.json();
  expect(manifest).toMatchObject({ name: 'Cabinet', display: 'standalone', start_url: '/' });
  for (const icon of manifest.icons) expect((await fetch(srv.url + icon.src)).headers.get('content-type')).toBe('image/png');
  expect((await fetch(srv.url + '/apple-touch-icon.png')).ok).toBe(true);
});
