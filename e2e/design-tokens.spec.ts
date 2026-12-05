import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

// The design tokens in apps/web/src/styles.css are a contract other components build
// on (the sidebar, folder cards, floating controls), so check they reach the page.

const PORT = 4793;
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

const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
/** Durations come back minified (".18s"), so compare them in milliseconds. */
const ms = async (page: Page, name: string) => {
  const v = await token(page, name);
  return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
};

test('design tokens are defined and chrome uses the sans role', async ({ page }) => {
  await blockInternet(page);
  await page.goto(srv.url + '/library');
  await expect(page.locator('.btn').first()).toBeVisible();

  expect(await token(page, '--color-sidebar')).toBe('#eceae2');
  expect(await token(page, '--radius-sm')).toBe('6px');
  expect(await token(page, '--radius-card')).toBe('10px');
  expect(await token(page, '--radius-pill')).not.toBe('');
  expect(await token(page, '--shadow-float')).not.toBe('');
  expect(await ms(page, '--motion-fast')).toBe(180);
  expect(await ms(page, '--motion-move')).toBe(320);
  for (const name of ['manila', 'sage', 'grey']) {
    expect(await token(page, `--color-folder-${name}`)).toMatch(/^#[0-9a-f]{6}$/);
    expect(await token(page, `--color-folder-${name}-back`)).toMatch(/^#[0-9a-f]{6}$/);
  }
  expect(await token(page, '--color-label-plate')).toMatch(/^#[0-9a-f]{6}$/);
  expect(await token(page, '--color-label-brass')).toBe('#86681f');

  // Chrome is sans, content titles are serif.
  const btn = page.locator('.btn').first();
  expect(await btn.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Libre Franklin');
  expect(await btn.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('6px');
  expect(await page.locator('.chip').first().evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Libre Franklin');
  expect(await page.locator('.item-title').first().evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Newsreader');

  await page.goto(srv.url + '/search');
  expect(await page.locator('.card').first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('10px');
});

test('motion tokens drop to zero under prefers-reduced-motion', async ({ page }) => {
  await blockInternet(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(srv.url + '/library');
  await expect(page.locator('.btn').first()).toBeVisible();
  expect(await ms(page, '--motion-fast')).toBe(0);
  expect(await ms(page, '--motion-move')).toBe(0);
});
