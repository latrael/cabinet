// The page of a thing: its fields, its tasks, what links to it, and a second page beside it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary, idOf } from './home-base.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let server: ServerHandle;
let page: Page;

test.beforeAll(async ({ browser }) => {
  lib = homeBaseLibrary();
  server = await startCabinet(lib.dir);
  page = await browser.newPage();
});
test.afterAll(async () => {
  await page?.close();
  await server?.stop();
  lib?.cleanup();
});

const file = (path: string) => readFileSync(join(lib.dir, path), 'utf8');
const inFile = (path: string) => expect.poll(() => file(path));
const open = (slug: string) => page.goto(`${server.url}/notes/${idOf(slug)}`);

/** The page in the main sheet, and the one beside it. */
const main = () => page.locator('.nt-pane:not([hidden]), .sh-sheet > .pg').first();
const beside = () => page.getByTestId('beside');
const field = (label: string) => page.getByTestId('fields').locator('.pg-field', { has: page.getByRole('heading', { name: new RegExp(`^${label} ?\\d*$`) }) });
const text = (where: Locator) => where.getByRole('textbox', { name: 'Note', exact: true });
/** From the "…" menu of a page. */
const choose = async (where: Locator, entry: string | RegExp) => {
  await where.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: entry }).click();
};
const typeAtEnd = async (where: Locator, words: string) => {
  await text(where).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(words);
};

test('the fields of a kind are changed where they stand, and land in the file', async () => {
  const path = 'notes/Classes/how-rooms-sound.md';
  await open('how-rooms-sound');
  await expect(page.getByTestId('item-title')).toHaveValue('How rooms sound');

  await field('Status').getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Finished' }).click();
  await expect(page.getByTestId('stage')).toHaveText('Finished');

  await field('Progress').getByRole('button', { name: 'Progress: one more' }).click();
  await expect(field('Progress')).toContainText('5 of 12');

  await field('Next').getByRole('textbox').fill('Lecture 6: diffusion');
  await field('Next').getByRole('textbox').press('Enter');

  await inFile(path).toMatch(/stage: Finished[\s\S]*progress: 5\/12|progress: 5\/12[\s\S]*stage: Finished/);
  await inFile(path).toContain('next: "Lecture 6: diffusion"');

  // The lectures name this page in their own field, so they are listed here.
  await expect(field('Classes')).toContainText('Lecture 1: What a wall does');

  await page.reload();
  await expect(field('Progress')).toContainText('5 of 12');
  await expect(field('Next').getByRole('textbox')).toHaveValue('Lecture 6: diffusion');
});

test('a date, a web address and a linked item are kept as the file has them', async () => {
  await open('mina-okafor');
  await field('Last talked').locator('input').fill('2026-03-09');
  await expect(field('Last talked').getByRole('button').first()).toHaveText('March 9, 2026');
  await inFile('notes/People/mina-okafor.md').toMatch(/last_talked: ['"]?2026-03-09/);

  await open('paper-lantern');
  await field('Link').getByRole('textbox').fill('not an address');
  await field('Link').getByRole('textbox').press('Enter');
  await expect(page.getByText('isn’t a web address')).toBeVisible();
  await field('Link').getByRole('textbox').fill('example.com/lantern');
  await field('Link').getByRole('textbox').press('Enter');
  await expect(field('Link').getByRole('link')).toHaveAttribute('href', 'https://example.com/lantern');

  await expect(field('People').getByRole('link', { name: 'Mina Okafor' })).toBeVisible();
  await field('People').getByRole('button', { name: 'Remove Mina Okafor' }).click();
  await expect(field('People').getByRole('link')).toHaveCount(0);
  await inFile('notes/Projects/paper-lantern.md').not.toContain('people:');
});

test('kind, tags and cover', async () => {
  const path = 'notes/Workshop/glue-tests.md';
  await open('glue-tests');
  await page.getByTestId('kind').click();
  await page.getByRole('menuitem', { name: 'Idea' }).click();
  await expect(page.getByTestId('kind')).toHaveText('Idea');
  await inFile(path).toContain('kind: idea');
  // The kind a note has anyway isn't written down.
  await page.getByTestId('kind').click();
  await page.getByRole('menuitem', { name: 'Note', exact: true }).click();
  await inFile(path).not.toContain('kind:');

  // Two quick ones after another: both stay.
  await page.getByRole('button', { name: 'Add a tag' }).click();
  await page.getByRole('combobox', { name: 'Add a tag' }).or(page.getByRole('textbox', { name: 'Add a tag' })).fill('paste');
  await page.keyboard.press('Enter');
  await page.keyboard.type('damp');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await inFile(path).toMatch(/making[\s\S]*paste[\s\S]*damp/);
  await page.getByRole('button', { name: 'Remove paste' }).click({ force: true });
  await inFile(path).not.toContain('paste\n');

  await page.getByRole('button', { name: 'Add a cover' }).click();
  await page.getByRole('dialog', { name: 'Pick a picture' }).getByRole('button', { name: /Hokusai/ }).first().click();
  await expect(main().locator('.pg-cover')).toBeVisible();
  await inFile(path).toContain('cover: print:');
  await page.keyboard.press('Escape');

  // Which part of it shows, without a mouse. Esc leaves it as it was.
  const slider = page.getByRole('slider', { name: 'Which part of the cover shows' });
  await choose(main(), 'Move the cover');
  await expect(slider).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const at = await slider.getAttribute('aria-valuenow');
  await page.keyboard.press('Enter');
  await expect(slider).toHaveCount(0);
  await inFile(path).toContain(`cover_y: ${at}`);
  await choose(main(), 'Move the cover');
  await expect(slider).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(slider).toHaveCount(0);
  await choose(main(), 'Move the cover');
  await expect(slider).toHaveAttribute('aria-valuenow', at!);
  await expect(slider).toBeFocused();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Change cover' }).click();
  await page.getByRole('button', { name: 'None' }).click();
  await expect(main().locator('.pg-cover')).toHaveCount(0);
  await inFile(path).not.toContain('cover:');
});

test('tasks are ticked and added in the text that is open, and nothing typed is lost', async () => {
  const path = 'notes/Projects/bread-club.md';
  await open('bread-club');
  await typeAtEnd(main(), '\nTyped a moment ago.');
  // Not saved yet, and a task is ticked already.
  await page.getByRole('button', { name: /^Tasks/, pressed: false }).click();
  const tasks = page.getByTestId('page-tasks');
  await expect(tasks.getByRole('checkbox')).toHaveCount(4);
  await tasks.getByRole('checkbox', { name: 'Borrow three more proofing baskets' }).click();
  await tasks.getByRole('textbox', { name: 'Add a task' }).fill('Buy rye');
  await tasks.getByRole('textbox', { name: 'Add a task' }).press('Enter');
  await expect(tasks.getByRole('checkbox', { name: 'Buy rye' })).toBeVisible();
  // Done ones are last.
  await expect(tasks.getByRole('checkbox').last()).toBeChecked();

  await inFile(path).toContain('- [x] Borrow three more proofing baskets');
  await inFile(path).toContain('- [ ] Buy rye');
  await inFile(path).toContain('Typed a moment ago.');
  await expect(page.getByTestId('conflict-dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Page', exact: true }).click();
  await expect(text(main())).toContainText('Typed a moment ago.');
  await expect(text(main())).toContainText('Buy rye');
  await expect(main().getByText('Saved', { exact: true })).toBeVisible();
});

test('what links here says how, and something close can be linked with a button', async () => {
  await open('idea-shared-oven');
  await expect(page.getByTestId('backlinks')).toContainText('Neighborhood bread club');
  await expect(page.getByTestId('backlinks')).toContainText('Grew out of One oven for the whole street.');

  await page.getByRole('button', { name: /^Might belong together/ }).click();
  const first = page.getByTestId('related').getByRole('button', { name: /^Link to/ }).first();
  const title = (await first.getAttribute('aria-label'))!.replace('Link to ', '');
  await first.click();
  await inFile('notes/Ideas/idea-shared-oven.md').toContain('## Related');
  await expect(page.getByTestId('related').getByRole('button', { name: `Link to ${title}` })).toHaveCount(0);
  await page.getByRole('button', { name: /^Links from here/ }).click();
  await expect(page.getByTestId('outgoing')).toContainText(title);

  // The same in the panel on the right, and drawn.
  await page.getByRole('button', { name: 'What links here' }).click();
  await expect(page.getByTestId('links-panel').getByRole('region', { name: 'Links here' })).toContainText('Neighborhood bread club');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByTestId('graph-panel').getByRole('link', { name: /Neighborhood bread/ }).click();
  await expect(main().getByTestId('item-title')).toHaveValue('Neighborhood bread club');
  await beside().getByRole('button', { name: 'Close' }).click();
});

test('two pages at once: each saves its own text, and keys go to the one you are in', async () => {
  await open('garden-bench');
  await page.locator('.sh-side, .sh-sidebar, aside, nav').getByRole('link', { name: 'Paper lantern' }).first().click({ modifiers: ['Shift'] });
  await expect(beside().getByTestId('item-title')).toHaveValue('Paper lantern');

  await typeAtEnd(main(), ' Oiled it again.');
  await typeAtEnd(beside(), '\nBeside the bench.');
  await inFile('notes/Projects/garden-bench.md').toContain('Oiled it again.');
  await inFile('notes/Projects/paper-lantern.md').toContain('Beside the bench.');
  expect(file('notes/Projects/garden-bench.md')).not.toContain('Beside the bench.');

  // The page beside was typed in last, so it is the one to read.
  await page.keyboard.press('ControlOrMeta+e');
  await expect(beside().getByTestId('note-reading')).toBeVisible();
  await expect(main().getByTestId('note-reading')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+e');
  await text(main()).click();
  await page.keyboard.press('ControlOrMeta+e');
  await expect(main().getByTestId('note-reading')).toBeVisible();
  await expect(beside().getByTestId('note-reading')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+e');
});

test('a page goes from beside to full and back in the middle of a word', async () => {
  const path = 'notes/Projects/paper-lantern.md';
  await typeAtEnd(beside(), '\nOne');
  await beside().getByRole('button', { name: 'Open in full' }).click();
  await expect(beside()).toHaveCount(0);
  await expect(main().getByTestId('item-title')).toHaveValue('Paper lantern');
  await typeAtEnd(main(), ' two');
  await choose(main(), 'Open beside');
  await typeAtEnd(beside(), ' three.');
  await expect(text(beside())).toContainText('One two three.');
  await inFile(path).toContain('One two three.');
  await expect(page.getByTestId('conflict-dialog')).toHaveCount(0);
  // The main sheet let go of it.
  await expect(page.locator(`[data-note="${idOf('paper-lantern')}"]`)).toHaveCount(0);
  await beside().getByRole('button', { name: 'Close' }).click();
});

test('the folders are next to a note only when it was opened from them', async () => {
  const tree = page.getByTestId('notes-tree');
  await page.goto(`${server.url}/notes`);
  await expect(page.getByTestId('notes-home')).toContainText('Folders');
  await tree.getByRole('treeitem', { name: 'Workshop' }).click();
  await tree.getByRole('treeitem', { name: 'Glue tests' }).click();
  await expect(page.getByTestId('item-title')).toHaveValue('Glue tests');
  await expect(tree).toBeVisible();

  // From the sidebar a note opens by itself, and the folders are one button away.
  await page.getByRole('link', { name: 'Paper lantern' }).first().click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.nt-pane:not([hidden])').getByTestId('item-title')).toHaveValue('Paper lantern');
  await expect(tree).toBeHidden();
  await main().getByRole('button', { name: 'Show folders' }).click();
  await expect(tree.getByRole('treeitem', { name: 'Paper lantern' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+Shift+\\');
  await expect(tree).toBeHidden();
});

test('something saved has the same page: why, notes, what was saved', async () => {
  const { items } = (await (await fetch(`${server.url}/api/items?type=article`)).json()) as { items: Array<{ id: string; slug: string }> };
  const path = 'sources/japanese-listening-rooms.md';
  await page.goto(`${server.url}/item/${items.find((i) => i.slug === 'japanese-listening-rooms')!.id}`);
  await expect(page.getByTestId('kind')).toHaveText('Reading');
  await expect(page.getByTestId('reader')).toContainText('In a narrow street behind the station');
  const saved = file(path).split('## Content')[1];

  await page.getByRole('textbox', { name: 'Notes', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Cedar again.');
  await inFile(path).toContain('Cedar again.');
  expect(file(path).split('## Content')[1].trim()).toBe(saved.trim());

  await field('Status').getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
  await inFile(path).toContain('stage: Read');

  // Beside a note, it is the same page in one column.
  await open('glue-tests');
  await page.goBack();
  await choose(page.locator('.sh-sheet'), 'Open beside');
  await expect(beside().getByTestId('reader')).toContainText('In a narrow street');
  await beside().getByRole('button', { name: /^Fields/ }).click();
  await expect(beside().getByTestId('fields')).toContainText('Listening rooms');
});

test('on a phone the fields are a line above the text, and open', async ({ browser }) => {
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await phone.goto(`${server.url}/notes/${idOf('bread-club')}`);
  const fields = phone.getByRole('button', { name: /^Fields/ });
  await expect(fields).toContainText('Theo Lindqvist');
  await fields.click();
  await expect(phone.getByTestId('fields')).toContainText('Folder');
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await phone.close();
});
