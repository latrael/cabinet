import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

// The design tokens in apps/web/src/styles.css are a contract other components build
// on (the sidebar, folder cards, floating controls), so check they reach the page.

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

const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
/** Durations come back minified (".18s"), so compare them in milliseconds. */
const ms = async (page: Page, name: string) => {
  const v = await token(page, name);
  return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
};

test('design tokens are defined and chrome uses the sans role', async ({ page }) => {
  await blockInternet(page);
  await page.goto(srv.url + '/library');
  await expect(page.locator('.library-tile').first()).toBeVisible();

  expect(await token(page, '--color-sidebar')).toBe('#f7f5f0');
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

  // Titles are serif, everything else is sans, and corners are round.
  const style = (selector: string, name: 'fontFamily' | 'fontSize' | 'borderTopLeftRadius') =>
    page
      .locator(selector)
      .first()
      .evaluate((el, n) => getComputedStyle(el)[n], name);
  expect(await style('.page-title', 'fontFamily')).toContain('Newsreader');
  expect(await style('.page-title', 'fontSize')).toBe('27px');
  expect(await style('.library-name', 'fontFamily')).toContain('Newsreader');
  expect(await style('.library-excerpt', 'fontFamily')).toContain('Libre Franklin');
  expect(await style('.ui-vtab', 'fontFamily')).toContain('Libre Franklin');
  expect(await style('.ui-vtab', 'fontSize')).toBe('12.5px');
  expect(await style('.library-tile', 'borderTopLeftRadius')).toBe('10px');

  await page.goto(srv.url + '/canvases');
  const button = page.getByTestId('new-canvas');
  await expect(button).toHaveCSS('border-top-left-radius', '9px');
  await expect(button).toHaveCSS('font-family', /Libre Franklin/);

  // Nothing in the app shouts in capitals, and what you type is sans.
  for (const path of ['/library', '/canvases', '/settings', '/settings/capture', '/chat', '/profile', '/graph']) {
    await page.goto(srv.url + path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const odd = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.sh *')]
        .filter((el) => {
          const css = getComputedStyle(el);
          return css.textTransform === 'uppercase' || (el.matches('input, select, button') && css.fontFamily.includes('Newsreader'));
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(odd, path).toEqual([]);
  }
});

test('motion tokens drop to zero under prefers-reduced-motion', async ({ page }) => {
  await blockInternet(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(srv.url + '/library');
  await expect(page.locator('.library-tile').first()).toBeVisible();
  expect(await ms(page, '--motion-fast')).toBe(0);
  expect(await ms(page, '--motion-move')).toBe(0);
});
