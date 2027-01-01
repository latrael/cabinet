// The inbox: what came in and waits to be kept or archived, what it goes with, what kind it is, the
// keyboard, "since you last looked", and a field to save something. No AI model in tests: what things
// go with comes from `## Related` lines written by hand.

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

const card = (page: Page, title: string) => page.getByTestId('inbox-card').filter({ hasText: title });
const count = (page: Page) => page.getByTestId('sidebar').getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Inbox/ });
const inbox = () => apiGet(srv.url, '/api/today');
const add = (title: string, body = 'A line about it.\n') => send('POST', '/api/items', { type: 'text', title, status: 'inbox', body }).then((r) => r.item as { id: string });
const statusOf = async (id: string) => (await apiGet(srv.url, `/api/items/${id}`)).item.status;

test('what came in shows with what it goes with, and the sidebar counts it', async ({ page }) => {
  const rooms = (await apiGet(srv.url, '/api/items/japanese-listening-rooms')).item;
  await add('Quiet rooms for listening', `A short piece on rooms built for listening.\n\n## Related\n- [[${rooms.slug}]]: the same idea, from Japan\n`);

  await page.goto(srv.url + '/inbox');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  const c = card(page, 'Quiet rooms for listening');
  await expect(c).toContainText('A short piece on rooms built for listening.');
  await expect(c.getByTestId('connects-to')).toContainText('the same idea, from Japan');
  const waiting = (await inbox()).inboxCount;
  await expect(page.getByTestId('inbox-lede')).toHaveText(`${waiting} things are waiting for you.`);
  await expect(count(page)).toHaveAttribute('aria-current', 'page');
  await expect(count(page)).toContainText(String(waiting));

  await c.getByTestId('connects-to').getByRole('link', { name: new RegExp(rooms.title) }).click();
  await expect(page.getByTestId('item-title')).toHaveValue(rooms.title);
});

test('the field saves a link or a thought with Enter, no questions asked', async ({ page }) => {
  await page.goto(srv.url + '/inbox');
  const bar = page.getByTestId('capture-bar');
  await bar.getByRole('textbox', { name: 'Capture' }).fill('Window seats want a reading lamp at shoulder height');
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: 'Saved' })).toBeVisible();
  await expect(bar.getByRole('textbox', { name: 'Capture' })).toHaveValue('');
  await expect(card(page, 'Window seats want a reading lamp')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('capture-sheet')).toHaveCount(0);
});

test('keeping and archiving take it away at once, a thought goes in its notes, and Undo brings it back', async ({ page }) => {
  const { id } = await add('Linen shades soften light', 'Linen diffuses more than paper.\n');
  await add('A note to throw away');
  await page.goto(srv.url + '/inbox');

  const linen = card(page, 'Linen shades soften light');
  await linen.getByRole('button', { name: 'Add a thought' }).click();
  await linen.getByRole('textbox', { name: 'Your thought' }).fill('Try a linen drum shade on the floor lamp.');
  await linen.getByRole('button', { name: 'Add to notes' }).click();
  await expect(page.getByRole('status')).toContainText('Added your thought');
  await expect.poll(async () => (await fetch(`${srv.url}/api/items/${id}/raw`)).text()).toContain('Try a linen drum shade on the floor lamp.');
  expect(await statusOf(id)).toBe('inbox');

  const before = (await inbox()).inboxCount;
  await linen.getByRole('button', { name: /^Keep/ }).click();
  await expect(linen).toHaveCount(0);
  await expect.poll(() => statusOf(id)).toBe('library');
  const trash = card(page, 'A note to throw away');
  await trash.getByRole('button', { name: /^Archive/ }).click();
  await expect(trash).toHaveCount(0);
  await expect.poll(async () => (await inbox()).inboxCount).toBe(before - 2);
  await expect(count(page)).toContainText(String(before - 2));

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).last().click();
  await expect(trash).toBeVisible();
  await expect.poll(async () => (await inbox()).inboxCount).toBe(before - 1);
});

test('it can be said what something is', async ({ page }) => {
  const { id } = await add('A bench under the window');
  await page.goto(srv.url + '/inbox');
  const bench = card(page, 'A bench under the window');
  await bench.getByRole('button', { name: /^Note\. Change/ }).click();
  await page.getByRole('menuitem', { name: 'Idea' }).click();
  await expect(bench.getByRole('button', { name: /^Idea\. Change/ })).toBeVisible();
  await expect.poll(async () => (await apiGet(srv.url, `/api/items/${id}`)).item.frontmatter.kind).toBe('idea');
  expect(await statusOf(id)).toBe('inbox');
});

test('the keyboard goes through the list', async ({ page }) => {
  const { id } = await add('Cork floors are quiet');
  await page.goto(srv.url + '/inbox');
  const cork = card(page, 'Cork floors are quiet');
  await expect(cork).toBeVisible();
  const title = (i: number) => page.getByTestId('inbox-card').nth(i).locator('h3').getByRole('link');
  await page.keyboard.press('ArrowDown');
  await expect(title(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(title(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(title(0)).toHaveText('Cork floors are quiet');
  await page.keyboard.press('k');
  await expect(cork).toHaveCount(0);
  await expect.poll(() => statusOf(id)).toBe('library');
  await expect(title(0)).toBeFocused();
  await page.keyboard.press('t');
  await expect(page.getByRole('textbox', { name: 'Your thought' })).toBeFocused();
  // Letters are only letters in a field.
  await page.keyboard.type('a k');
  await expect(page.getByRole('textbox', { name: 'Your thought' })).toHaveValue('a k');
});

test('it counts as seen once you have looked at it and leave, and says what is new after that', async ({ page }) => {
  await page.goto(srv.url + '/inbox');
  await expect(page.getByTestId('inbox-lede')).toContainText('waiting');
  const before = (await inbox()).since;
  await page.waitForTimeout(3500);
  await page.getByTestId('sidebar').getByRole('link', { name: 'Library', exact: true }).click();
  await expect.poll(async () => (await inbox()).since).not.toBe(before);

  await page.waitForTimeout(1100);
  await add('Felt under the chair legs');
  await page.goto(srv.url + '/inbox');
  await expect(page.getByTestId('inbox-lede')).toContainText('1 thing came in since this');
  await expect(page.getByRole('region', { name: /^New since/ }).getByTestId('inbox-card')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Waiting longer' })).toBeVisible();
});

test('all of them can be kept together, and then it says what will land here', async ({ page }) => {
  await page.goto(srv.url + '/inbox');
  const ids: string[] = (await inbox()).items.map((t: { item: { id: string } }) => t.item.id);
  const waiting = page.getByRole('region', { name: 'Waiting longer' });
  await expect(waiting).toBeVisible();
  const many = await waiting.getByTestId('inbox-card').count();
  await waiting.getByRole('button', { name: `Keep all ${many}` }).click();
  await expect(waiting).toHaveCount(0);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(waiting.getByTestId('inbox-card')).toHaveCount(many);

  await waiting.getByRole('button', { name: `Archive all ${many}` }).click();
  await page.getByTestId('inbox-card').getByRole('button', { name: /^Keep/ }).click();
  await expect(page.getByTestId('inbox-empty')).toContainText('All caught up');
  await expect(page.getByTestId('inbox-empty')).toContainText('What you save lands here first');
  await expect(count(page)).toHaveCount(0);
  await expect.poll(async () => (await Promise.all(ids.map(statusOf))).includes('inbox')).toBe(false);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('everything is in reach, with no sideways scrolling', async ({ page }) => {
    await add('A very long title that has to go over more than one line on a phone', 'https://example.com/a-very-long-address-without-any-place-to-break-it-that-would-push-the-page-wide\n');
    await page.goto(srv.url + '/inbox');
    const c = card(page, 'A very long title');
    for (const name of [/^Keep/, /^Archive/, 'Add a thought', /^More for/]) await expect(c.getByRole('button', { name })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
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
