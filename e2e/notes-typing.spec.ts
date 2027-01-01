import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

// Typing in a note, key by key: text stays where it is and looks like what it is.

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
  page.on('pageerror', (e) => {
    throw e;
  });
});

const pane = (page: Page) => page.locator('.nt-pane:not([hidden])');
const editor = (page: Page) => pane(page).getByTestId('notes-editor').locator('.cm-content');
const heading = (page: Page) => editor(page).locator('.cm-l-heading');

/** Open a new note with the cursor at its end; returns what its file says. */
async function open(page: Page, title: string, body = '') {
  const r = await fetch(srv.url + '/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, body }) });
  const { item } = (await r.json()) as { item: { id: string; path: string } };
  await page.goto(srv.url + `/notes/${item.id}`);
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  return () => readFileSync(join(lib.dir, item.path), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

/** How far the first letter of `text` is from the left edge of the page. */
const left = (page: Page, text: string) =>
  editor(page).evaluate((el, t) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.textContent!.indexOf(t);
      if (at < 0) continue;
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + 1);
      return Math.round(r.getBoundingClientRect().left - el.getBoundingClientRect().left);
    }
    return null;
  }, text);

test('nothing typed under a line turns it into a heading', async ({ page }) => {
  const body = await open(page, 'No headings');
  await page.keyboard.type('Buy milk\n');
  for (const key of '- eggs') {
    await page.keyboard.type(key);
    await expect(heading(page)).toHaveCount(0);
  }
  await page.keyboard.type('\n\nTotal\n');
  for (const key of ['=', '=', 'Backspace', 'Backspace', '-', '-', '-', 'Enter']) {
    await page.keyboard.press(key);
    await expect(heading(page)).toHaveCount(0);
  }
  for (const key of '#tag') {
    await page.keyboard.type(key);
    await expect(heading(page)).toHaveCount(0);
  }
  await page.keyboard.type('\n## Real');
  await expect(heading(page)).toHaveText('## Real');
  await expect.poll(body).toBe('Buy milk\n\n- eggs\n\nTotal\n\n---\n\n#tag\n\n## Real');

  await page.keyboard.press('ControlOrMeta+e');
  const reading = pane(page).getByTestId('note-reading');
  await expect(reading.locator('h1, h2')).toHaveText(['Real']);
  await expect(reading.locator('hr')).toHaveCount(1);
});

test('text after a list starts at the edge, however the list was left', async ({ page }) => {
  const body = await open(page, 'Leaving lists');
  await page.keyboard.type('- one\ntwo\n\nplain by Enter\n- three\n');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('plain by Backspace');
  expect(await left(page, 'plain by Enter')).toBe(0);
  expect(await left(page, 'plain by Backspace')).toBe(0);
  expect(await left(page, 'two')).toBeGreaterThan(20);
  await expect.poll(body).toBe('- one\n- two\n\nplain by Enter\n\n- three\nplain by Backspace');

  await page.keyboard.press('ControlOrMeta+e');
  const reading = pane(page).getByTestId('note-reading');
  await expect(reading.locator('li')).toHaveText(['one', 'two', 'three']);
  await expect(reading.locator('p')).toHaveText(['plain by Enter', 'plain by Backspace']);
});

test('Tab indents a bullet one level and never breaks it', async ({ page }) => {
  const body = await open(page, 'Tab');
  await page.keyboard.type('- one');
  await page.keyboard.press('Tab'); // nothing to go under
  await page.keyboard.type('\n');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('under\n\nback');
  await expect.poll(body).toBe('- one\n    - under\n- back');
  expect(await left(page, 'under')).toBeGreaterThan(await left(page, 'one') as number);
  expect(await left(page, 'back')).toBe(await left(page, 'one'));

  await page.keyboard.type('\n\n');
  await page.keyboard.press('Tab');
  await page.keyboard.type('spaced');
  await expect(editor(page).locator('.cm-md-code')).toHaveCount(0);
});

test('the cursor steps over bullets, and lines stay still', async ({ page }) => {
  await open(page, 'Still', 'First\n- one\n    - two\n- [ ] three\n> four\n1. five');
  const words = ['First', 'one', 'two', 'three', 'four', 'five'];
  const where = () => Promise.all(words.map((w) => left(page, w)));
  const before = await where();
  // Left through the whole note: every step lands in text, and it ends at the top.
  for (let i = 0; i < 32; i++) {
    await page.keyboard.press('ArrowLeft');
    expect(await where()).toEqual(before);
  }
  await page.keyboard.type('X');
  await expect(editor(page).locator('.cm-line').first()).toHaveText('XFirst');

  // A click left of a bullet, or Home, is the start of its text.
  const line = editor(page).locator('.cm-line').nth(1);
  await line.click({ position: { x: 1, y: 10 } });
  await page.keyboard.type('A');
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  await page.keyboard.type('B');
  await expect(line).toHaveText('•BAone');
});
