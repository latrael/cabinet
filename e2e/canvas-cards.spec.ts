// Issue #34: library cards, text cards, free text, groups, colours, missing items, drops and
// pasted links, and canvases written by other tools.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CanvasDocument, CanvasNode } from '../packages/core/src/canvas.ts';
import { expectOpened } from './fixtures/canvas.ts';
import { cardsCanvasDoc, foreignCanvasDoc } from './fixtures/canvas-cards.ts';
import { blockInternet, pasteText, ROOT, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

const api = async (path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
};

async function putCanvas(slug: string, doc: CanvasDocument) {
  const current = await api(`/api/canvases/${slug}`);
  await api(`/api/canvases/${slug}`, 'PUT', { doc, baseHash: current.hash });
}

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir);
  await api('/api/canvases'); // Main comes with the sample library; seeded if not
  await api('/api/canvases', 'POST', { name: 'Foreign' });
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  await putCanvas('main', cardsCanvasDoc());
  await putCanvas('foreign', foreignCanvasDoc());
});

const file = (slug = 'main'): CanvasDocument => JSON.parse(readFileSync(join(lib.dir, 'canvases', `${slug}.canvas`), 'utf8'));
const nodeIn = (id: string, slug = 'main'): CanvasNode | undefined => file(slug).nodes.find((n) => n.id === id);
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
/** The colour a card was given, as it is drawn: the whole card takes a wash of it. */
const tone = (page: Page, id: string) => card(page, id).evaluate((el) => getComputedStyle(el).getPropertyValue('--node-color-shown').trim());
const background = (page: Page, id: string) => card(page, id).evaluate((el) => getComputedStyle(el).backgroundColor);
const scale = async (page: Page) => Number((await page.getByTestId('zoom-level').textContent())!.replace('%', '')) / 100;

async function open(page: Page, slug = 'main') {
  await page.goto(`${srv.url}/canvases/${slug}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

async function dragBy(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

/** World coordinates of a client point, from the plane's transform. */
async function toWorld(page: Page, p: { x: number; y: number }): Promise<[number, number]> {
  return page.getByTestId('canvas-plane').evaluate((el, pt) => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(el.style.transform)!;
    const r = el.parentElement!.getBoundingClientRect();
    return [(pt.x - r.left - Number(m[1])) / Number(m[3]), (pt.y - r.top - Number(m[2])) / Number(m[3])] as [number, number];
  }, p);
}

test('every item renders from the library: its kind, where it is from, title, the why line and covers', async ({ page }) => {
  await open(page);
  const expectCard = async (id: string, kicker: RegExp, title: string, context?: RegExp) => {
    await expect(card(page, id).locator('.cv-kicker')).toHaveText(kicker);
    await expect(card(page, id).locator('.cv-title')).toHaveText(title);
    if (context) await expect(card(page, id).locator('.cv-why')).toHaveText(context);
  };
  await expectCard('c-article', /^\s*Reading\s*The Quiet Journal$/, 'Japanese listening rooms', /^The low warm light is exactly the feeling I want for the reading corner\.$/);
  await expectCard('c-link', /^\s*Reading\s*Home Example$/, 'Choosing bulb colour temperature');
  await expectCard('c-pdf', /^\s*Reading\s*PDF$/, 'A primer on small-room acoustics', /dampening/);
  await expectCard('c-video', /^\s*Reading\s*YouTube$/, 'How a lacquer master is cut', /groove spacing/);
  await expectCard('c-quote', /^\s*Reading\s*Quote$/, 'Useful or beautiful');
  await expectCard('c-text', /^\s*(Note|Reading)\s*Text$/, 'Notes from the September record fair');
  // No why: the first line of the excerpt, in the same style.
  await expectCard('c-note', /^\s*Note$/, 'What makes a room calm', /Three things keep coming up/);

  // The image card leads with its picture, which keeps its ratio (object-fit: cover, never stretched).
  const img = card(page, 'c-image').locator('.cv-cover img');
  await expect(img).toHaveJSProperty('complete', true);
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe('cover');
  // Its name is under it, on one line.
  await expect(card(page, 'c-image').locator('.cv-kicker')).toHaveText('Paper lamp in a dim room');

  // No tags, no date.
  await expect(card(page, 'c-article')).not.toContainText('#');

  // A taller card shows the cover.
  await expect(card(page, 'c-article').locator('.cv-cover')).toHaveCount(0);
  await card(page, 'c-article').click();
  for (let i = 0; i < 7; i++) await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => nodeIn('c-article')!.height).toBeGreaterThanOrEqual(200);
  await expect(card(page, 'c-article').locator('.cv-cover img')).toBeVisible();
});

test('editing the item elsewhere updates its card without reopening the canvas', async ({ page }) => {
  await open(page);
  const rooms = await api('/api/resolve?ref=japanese-listening-rooms');
  await api(`/api/items/${rooms.id}`, 'PUT', { frontmatter: { why: 'Changed somewhere else' } });
  await expect(card(page, 'c-article').locator('.cv-why')).toHaveText('Changed somewhere else');
  expect(JSON.stringify(file())).not.toContain('Changed somewhere else'); // never copied into the canvas
});

test('click selects; double-click, Enter and Open open the item; Back and Esc return to the same view and card', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const transform = await page.getByTestId('canvas-plane').evaluate((el) => el.style.transform);
  const sameView = new RegExp(transform.replace(/[().]/g, '\\$&'));

  await card(page, 'c-article').click();
  await expect(card(page, 'c-article')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/canvases\/main$/);

  await page.locator('[data-action="open"]').click();
  await expectOpened(page, 'Japanese listening rooms');
  await page.goBack();
  await expect(page.getByTestId('canvas-plane')).toHaveAttribute('style', sameView);
  await expect(card(page, 'c-article')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'c-article')).toBeFocused();

  await page.keyboard.press('Enter');
  await expectOpened(page, 'Japanese listening rooms');
  await page.keyboard.press('Escape'); // Esc on the item page goes back to the canvas
  await expect(page).toHaveURL(/\/canvases\/main$/);
  await expect(page.getByTestId('canvas-plane')).toHaveAttribute('style', sameView);

  await card(page, 'c-pdf').dblclick();
  await expectOpened(page, 'A primer on small-room acoustics');
});

test('text cards edit in place, render Markdown, grow to fit and save', async ({ page }) => {
  await open(page);
  // Double-click edits; Esc saves.
  await card(page, 't-card').dblclick({ position: { x: 200, y: 24 } }); // beside the heading, not on the link
  const box = page.getByRole('textbox', { name: 'Text card' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(cardsCanvasDoc().nodes.find((n) => n.id === 't-card')!.text as string);
  await box.fill('# Plan\n\nSome **bold** words.\n\n- one\n- two\n- three\n- four\n- five\n- six\n- seven');
  await page.keyboard.press('Escape');
  await expect.poll(() => nodeIn('t-card')!.text).toContain('Some **bold** words.');
  await expect(card(page, 't-card').locator('h1')).toHaveText('Plan');
  await expect(card(page, 't-card').locator('strong')).toHaveText('bold');
  await expect(card(page, 't-card').locator('li')).toHaveCount(7);
  // It grew to fit the longer text (it was 152 tall), on the grid.
  await expect.poll(() => nodeIn('t-card')!.height).toBeGreaterThan(152);
  expect(nodeIn('t-card')!.height % 8).toBe(0);
  const grown = nodeIn('t-card')!.height;
  // One undo step for the edit and its growth.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => [nodeIn('t-card')!.height, (nodeIn('t-card')!.text as string).startsWith('## Next')]).toEqual([152, true]);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => nodeIn('t-card')!.height).toBe(grown);

  // Enter on a selected text card edits too; clicking away saves.
  await card(page, 't-free').click();
  await page.keyboard.press('Enter');
  const free = page.getByRole('textbox', { name: 'Free text' });
  await expect(free).toBeFocused();
  await free.fill('Quiet, *or* calm?');
  await page.mouse.click(1300, 860);
  await expect.poll(() => nodeIn('t-free')!.text).toBe('Quiet, *or* calm?');
  await expect(card(page, 't-free').locator('em')).toHaveText('or');
  expect(await card(page, 't-free').locator('.cv-plain').evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight])).toEqual(['24px', '600']);
  expect(nodeIn('t-free')!.cabinetStyle).toBe('plain');

  // T then a click: new free text, open for typing at once.
  await page.keyboard.press('t');
  await page.mouse.click(1200, 820);
  const typing = page.getByRole('textbox', { name: 'Free text' });
  await expect(typing).toBeFocused();
  await page.keyboard.type('A new thought');
  await page.keyboard.press('Escape');
  await expect.poll(() => file().nodes.filter((n) => n.text === 'A new thought' && n.cabinetStyle === 'plain').length).toBe(1);
  // Free text is never narrower than 120.
  const added = file().nodes.find((n) => n.text === 'A new thought')!;
  await card(page, added.id).click();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Alt+Shift+ArrowLeft');
  await expect.poll(() => nodeIn(added.id)!.width).toBe(120);
});

test('a [[link]] in a text card shows the item title, opens the item and Back returns', async ({ page }) => {
  await open(page);
  // Resolved: the item's title, linking to it by id. A link to nothing reads as words.
  await expect(card(page, 't-card').locator('a')).toHaveText('Japanese listening rooms');
  await expect(card(page, 't-card').locator('a')).toHaveAttribute('data-id', /.+/);
  await card(page, 't-card').locator('a').click();
  await expectOpened(page, 'Japanese listening rooms');
  await page.goBack();
  await expect(card(page, 't-card')).toBeVisible();
});

test('groups wrap the selection, move their members, resize and rename in place', async ({ page }) => {
  await open(page);
  await card(page, 'c-pdf').click();
  await card(page, 'c-video').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('g');
  await expect.poll(() => file().nodes.filter((n) => n.type === 'group').length).toBe(2);
  const group = file().nodes.find((n) => n.type === 'group' && n.id !== 'g-lighting')!;
  // 24px around the two cards (0,640 → 546,790); groups sit behind everything.
  expect([group.x, group.y, group.width, group.height]).toEqual([-24, 616, 592, 200]);
  expect(file().nodes[0].type).toBe('group');

  // Drag the group by its name: the cards inside move with it.
  const tab = card(page, group.id).locator('.cv-group-label');
  const s = await scale(page);
  const t0 = (await tab.boundingBox())!; // under the top resize strip: the tab still wins
  await dragBy(page, t0.x + 20, t0.y + t0.height - 6, 80 * s, 0);
  await expect.poll(() => [nodeIn(group.id)!.x, nodeIn('c-pdf')!.x, nodeIn('c-video')!.x]).toEqual([56, 80, 376]);

  // Resize from the bottom-right handle.
  const se = page.locator('[data-handle="se"]');
  const h = (await se.boundingBox())!;
  await dragBy(page, h.x + h.width / 2, h.y + h.height / 2, 40 * s, 40 * s);
  await expect.poll(() => [nodeIn(group.id)!.width, nodeIn(group.id)!.height]).toEqual([632, 240]);

  // Double-click the name to rename it; Enter saves.
  await tab.dblclick({ force: true }); // the top resize strip lies over it; the tab still wins
  const input = page.getByRole('textbox', { name: 'Group name' });
  await expect(input).toBeFocused();
  await input.fill('Acoustics');
  await input.press('Enter');
  await expect.poll(() => nodeIn(group.id)!.label).toBe('Acoustics');
  await expect(card(page, group.id).locator('.cv-group-label')).toHaveText('Acoustics');

  // G with nothing selected drops an empty group in the middle of the view.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await expect.poll(() => file().nodes.filter((n) => n.type === 'group').length).toBe(3);
});

test('colours: the six presets on cards and groups, stored as JSON Canvas presets; hex colours are respected', async ({ page }) => {
  await open(page);
  const plain = await background(page, 'c-article');
  await card(page, 'c-article').click();
  await page.locator('[data-action="colour"]').click();
  const picker = page.getByTestId('canvas-color-picker');
  await expect(picker.getByRole('button')).toHaveCount(7);
  await picker.getByRole('button', { name: 'Red' }).click();
  await expect.poll(() => nodeIn('c-article')!.color).toBe('1');
  await expect(card(page, 'c-article')).toHaveAttribute('data-color', '1');
  expect(await tone(page, 'c-article')).toBe('#a3271b');
  expect(await background(page, 'c-article')).not.toBe(plain);

  // Every preset keeps its number, so Obsidian shows the same hue.
  const presets: Array<[string, string, string]> = [
    ['Orange', '2', '#a8561a'],
    ['Yellow', '3', '#836800'],
    ['Green', '4', '#2f6b4a'],
    ['Cyan', '5', '#1f6f78'],
    ['Purple', '6', '#5b3f7a'],
  ];
  for (const [name, id, hex] of presets) {
    await page.locator('[data-action="colour"]').click();
    await picker.getByRole('button', { name }).click();
    await expect.poll(() => nodeIn('c-article')!.color).toBe(id);
    expect(await tone(page, 'c-article')).toBe(hex);
  }
  await page.locator('[data-action="colour"]').click();
  await picker.getByRole('button', { name: 'No colour' }).click();
  await expect.poll(() => 'color' in nodeIn('c-article')!).toBe(false);
  expect(await background(page, 'c-article')).toBe(plain);

  // A group's frame takes the colour.
  await card(page, 'g-lighting').locator('.cv-group-label').click();
  await page.locator('[data-action="colour"]').click();
  await picker.getByRole('button', { name: 'Green' }).click();
  await expect.poll(() => nodeIn('g-lighting')!.color).toBe('4');
  await page.keyboard.press('Escape');
  expect(await tone(page, 'g-lighting')).toBe('#2f6b4a');
  expect(await card(page, 'g-lighting').locator('.cv-group-label').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(47, 107, 74)');

  // A hex colour from another tool is shown as given.
  expect(await tone(page, 'c-video')).toBe('#ff8800');
  // Undo covers colour changes.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => nodeIn('g-lighting')!.color).toBeUndefined();
});

test('a missing item keeps its place and its arrow, says so, and can be removed', async ({ page }) => {
  await open(page);
  const missing = card(page, 'c-missing');
  await expect(missing).toHaveAttribute('data-missing', 'true');
  await expect(missing).toContainText('Missing item');
  await expect(missing).toContainText('notes/old-idea.md');
  await expect(missing).toContainText('This item is no longer in your library.');
  expect(await missing.evaluate((el) => [getComputedStyle(el).borderTopStyle, getComputedStyle(el).boxShadow])).toEqual(['dashed', 'none']);
  await expect(page.locator('[data-edge-id="e-1"]')).toHaveCount(1);
  await missing.click();
  await expect(page.locator('[data-action="open"]')).toHaveCount(0);
  await page.locator('[data-action="remove"]').click();
  await expect.poll(() => [!!nodeIn('c-missing'), file().edges.length]).toEqual([false, 0]);
});

test('a dropped image opens the capture sheet and lands at the drop point, sized to its picture', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const vp = (await page.locator('[data-canvas-viewport]').boundingBox())!;
  const at = { x: vp.x + vp.width - 260, y: vp.y + vp.height - 220 };
  const world = await toWorld(page, at);
  const b64 = readFileSync(join(ROOT, 'sample-library/attachments/2026/06/01hy-paper-lamp.png')).toString('base64');
  await page.locator('[data-canvas-viewport]').evaluate(
    (el, { b64, x, y }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], 'dropped-lamp.png', { type: 'image/png' }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    },
    { b64, x: at.x, y: at.y },
  );
  const sheet = page.getByTestId('capture-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('capture-save').click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => file().nodes.length).toBe(cardsCanvasDoc().nodes.length + 1);
  const placed = file().nodes.at(-1)!;
  expect(placed.type).toBe('file');
  expect(placed.width).toBe(240);
  expect(Math.abs(placed.x + placed.width / 2 - world[0])).toBeLessThanOrEqual(8);
  // The height follows the picture once it loads (one undo step with the placement).
  await expect.poll(() => nodeIn(placed.id)!.height).not.toBe(264);
  const fitted = nodeIn(placed.id)!.height;
  expect(fitted % 8).toBe(0);
  await expect(card(page, placed.id).locator('.cv-cover img')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => !!nodeIn(placed.id)).toBe(false);
});

test('a pasted link is saved to the inbox and placed at the pointer, as a link card', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+0');
  const at = { x: 1100, y: 760 };
  await page.mouse.move(at.x, at.y);
  const world = await toWorld(page, at);
  await pasteText(page, 'https://example.com/cards-paste');
  await expect.poll(() => file().nodes.length).toBe(cardsCanvasDoc().nodes.length + 1);
  await expect(page.getByTestId('capture-sheet')).toHaveCount(0);
  const placed = file().nodes.at(-1)!;
  expect([placed.type, placed.width, placed.height]).toEqual(['file', 250, 130]);
  expect(Math.abs(placed.x + 125 - world[0])).toBeLessThanOrEqual(8);
  expect(Math.abs(placed.y + 65 - world[1])).toBeLessThanOrEqual(8);
  await expect(card(page, placed.id).locator('.cv-kicker')).toHaveText(/^\s*Reading\s*example.com$/);
  const inbox = await api('/api/items?status=inbox');
  expect(inbox.items.some((i: { url?: string }) => i.url === 'https://example.com/cards-paste')).toBe(true);
});

test('a canvas from another tool renders sensibly and keeps what Cabinet does not know', async ({ page }) => {
  await open(page, 'foreign');
  await expect(card(page, 'f-text').locator('h1')).toHaveText('Heading');
  await expect(card(page, 'f-text')).toHaveAttribute('data-color', '2');
  await expect(card(page, 'f-link')).toContainText('example.com');
  await expect(card(page, 'f-link')).toContainText('articles/quiet-rooms');
  await expect(card(page, 'f-file')).not.toHaveAttribute('data-missing', 'true');
  await expect(card(page, 'f-file').locator('img')).toBeVisible();
  await expect(card(page, 'f-shape')).toHaveAttribute('data-kind', 'unknown');
  await expect(card(page, 'f-shape')).toContainText('A shape from a newer tool');
  expect(await tone(page, 'f-group')).toBe('#1f6f78');

  // Edit something; the unknown node and the hex arrow colour survive the save untouched.
  await card(page, 'f-text').click();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => nodeIn('f-text', 'foreign')!.y).toBe(16);
  const saved = file('foreign');
  expect(saved.nodes.find((n) => n.id === 'f-shape')).toEqual(foreignCanvasDoc().nodes.find((n) => n.id === 'f-shape'));
  expect(saved.edges[0].color).toBe('#3366ff');
});
