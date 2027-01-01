// The pages that were there before the new window: Ask, the graph, the library and the window to save
// something, with kinds. The server runs without a model, so what it answers is given here.
import { expect, test, type Page } from '@playwright/test';
import { apiGet, blockInternet, pasteText, startCabinet, type ServerHandle } from './helpers.ts';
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

const LANTERN = { id: idOf('paper-lantern'), title: 'Paper lantern', type: 'note' };
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const newest = async (): Promise<Array<{ id: string; title: string; type: string; kind?: string; url?: string }>> => (await apiGet(srv.url, '/api/items?limit=10&sort=created')).items;

async function withModel(page: Page) {
  const asked: Array<{ chatId?: string; messages: Array<{ role: string; content: string }> }> = [];
  await page.route('**/api/ai/status', (r) => r.fulfill({ json: { provider: 'test', chat: true, embeddings: false, chatModel: 'Test model' } }));
  await page.route('**/api/chats', (r) => r.fulfill({ json: { chats: [{ id: 'old', title: 'Which lamp is warm?', updated: new Date(Date.now() - 3_600_000).toISOString() }] } }));
  await page.route('**/api/chats/old', (r) =>
    r.fulfill({
      json: {
        messages: [
          { role: 'user', content: 'Which lamp is warm?' },
          { role: 'assistant', content: 'The low one.' },
        ],
      },
    }),
  );
  await page.route('**/api/chat', (r) => {
    asked.push(r.request().postDataJSON());
    const events = [
      { t: 'tool', name: 'search', input: { query: 'lantern' } },
      { t: 'text', v: 'You are making one: ' },
      { t: 'text', v: '[[paper-lantern]].' },
      { t: 'items', items: { 'paper-lantern': LANTERN } },
      { t: 'done', chatId: 'new' },
    ];
    return r.fulfill({ contentType: 'application/x-ndjson', body: events.map((e) => JSON.stringify(e)).join('\n') + '\n' });
  });
  return asked;
}

test('Ask: a question, its answer with a link, another question, and the ones from before', async ({ page }) => {
  const asked = await withModel(page);
  await page.goto(srv.url + '/chat');
  await expect(page.getByRole('heading', { level: 1, name: 'Ask' })).toBeVisible();
  const field = page.getByTestId('chat-input');
  await expect(field).toBeFocused();
  await page.keyboard.type('Do I have anything about lanterns?');
  await page.keyboard.press('Enter');
  const answer = page.getByTestId('chat-answer');
  await expect(answer).toContainText('Searched for “lantern”');
  await expect(answer).toContainText('You are making one: Paper lantern.');
  await expect(page).toHaveURL(/\/chat\?id=new$/);
  await expect(answer).toHaveCount(1);

  // The keyboard is in the field again, and the next question goes on from there.
  await expect(field).toBeFocused();
  await page.keyboard.type('And paper?');
  await page.keyboard.press('Enter');
  await expect(answer).toHaveCount(2);
  expect(asked[1].messages.map((m) => m.content)).toEqual(['Do I have anything about lanterns?', 'You are making one: [[paper-lantern]].', 'And paper?']);

  // ⇧-click opens what it is based on beside, a click opens it in full.
  await answer.last().getByRole('link', { name: 'Paper lantern' }).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('beside')).toHaveAttribute('data-ref', `item:${LANTERN.id}`);
  await expect(page).toHaveURL(/\/chat/);
  await answer.last().getByRole('link', { name: 'Paper lantern' }).click();
  await expect(page).toHaveURL(new RegExp(LANTERN.id));

  await page.goto(srv.url + '/chat');
  await page.getByRole('link', { name: /Which lamp is warm\?/ }).click();
  await expect(page.getByTestId('chat-log')).toContainText('The low one.');
  await expect(page.getByRole('heading', { level: 1, name: 'Which lamp is warm?' })).toBeVisible();
  await page.getByRole('link', { name: 'New conversation' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ask' })).toBeVisible();
});

test('Ask without a model says so and leads to Settings', async ({ page }) => {
  await page.goto(srv.url + '/chat');
  await expect(page.getByTestId('chat-input')).toBeDisabled();
  await page.locator('.ask').getByRole('link', { name: 'Open Settings' }).click();
  await expect(page).toHaveURL(srv.url + '/settings');
});

test('the graph: kinds can be left out, a dot is picked by name and put in the middle', async ({ page }) => {
  await page.goto(`${srv.url}/graph?focus=${LANTERN.id}&depth=2`);
  const graph = page.getByTestId('graph-canvas');
  const count = async () => Number(await graph.getAttribute('data-nodes'));
  await expect.poll(count).toBeGreaterThan(3);
  const all = await count();

  const shown = page.getByRole('group', { name: 'Show' });
  const people = shown.getByRole('button', { name: /^People/ });
  await expect(people).toHaveAttribute('aria-pressed', 'true');
  await people.click();
  await expect(people).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(count).toBeLessThan(all);
  await people.click();
  await expect.poll(count).toBe(all);

  await shown.getByRole('button', { name: `${all} items` }).click();
  await page.getByRole('menuitem', { name: 'Mina Okafor' }).click();
  const pick = page.getByTestId('graph-pick');
  await expect(pick.getByRole('heading')).toHaveText('Mina Okafor');
  await expect(pick).toContainText('Person');
  await pick.getByRole('button', { name: 'Centre here' }).click();
  await expect(page).toHaveURL(new RegExp(`focus=${idOf('mina-okafor')}`));

  // Everything stays in view while it settles.
  await page.waitForTimeout(1500);
  const frame = (await page.locator('.sh-sheet').boundingBox())!;
  const spots = await page.evaluate(() => {
    const g = (window as unknown as { __cabinetGraph: { nodes: () => string[]; screen: (id: string) => { x: number; y: number } } }).__cabinetGraph;
    return g.nodes().map((id) => g.screen(id));
  });
  for (const { x, y } of spots) {
    expect(x).toBeGreaterThan(frame.x);
    expect(x).toBeLessThan(frame.x + frame.width);
    expect(y).toBeGreaterThan(frame.y);
    expect(y).toBeLessThan(frame.y + frame.height);
  }
});

test('the library: cards say their kind and where they are at, and the view switch keeps to the sheet', async ({ page }) => {
  await page.goto(srv.url + '/library?view=cards');
  const card = page.locator('.library-tile', { has: page.getByRole('link', { name: 'Paper lantern', exact: true }) });
  await expect(card).toContainText('Project');
  await expect(card).toContainText('Active');
  await expect(card.locator('img')).toBeVisible();

  const views = page.getByRole('group', { name: 'Library view' });
  const offCentre = async () => {
    const sheet = (await page.locator('.sh-sheet').boundingBox())!;
    const box = (await views.boundingBox())!;
    return Math.abs(sheet.x + sheet.width / 2 - (box.x + box.width / 2));
  };
  await expect.poll(offCentre).toBeLessThan(8);
  await card.getByRole('link', { name: 'Paper lantern' }).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('beside')).toBeVisible();
  await expect.poll(offCentre).toBeLessThan(8);
  const box = (await views.boundingBox())!;
  expect(box.x + box.width).toBeLessThan((await page.getByTestId('beside').boundingBox())!.x);
});

test('saving a thought as an idea that is growing', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await expect(page.locator('.library-tile').first()).toBeVisible();
  await pasteText(page, 'A lamp that dims when the record ends.');
  const sheet = page.getByTestId('capture-sheet');
  await sheet.getByRole('radio', { name: 'Note' }).click();
  const kind = sheet.getByTestId('capture-kind');
  const stage = sheet.getByTestId('capture-stage');
  await expect(kind).toHaveText('Note');
  await expect(stage).toHaveCount(0);
  await kind.click();
  await page.getByRole('menuitem', { name: 'Idea' }).click();
  // Back on the button it was opened from, and on to the stage with the keyboard.
  await expect(kind).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(stage).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Growing' }).click();
  await expect(stage).toHaveText('Growing');
  await sheet.getByTestId('capture-save').click();
  await expect(page.getByRole('status')).toContainText('Saved');
  const saved = (await newest()).find((i) => i.title.startsWith('A lamp that dims'))!;
  const { item } = await apiGet(srv.url, `/api/items/${saved.id}`);
  expect(item.frontmatter).toMatchObject({ kind: 'idea', stage: 'Growing' });
});

test('a link typed into the window is saved as a link, and its usual kind is not written down', async ({ page }) => {
  await page.goto(srv.url + '/library');
  await page.getByTestId('new').click();
  await page.getByRole('menuitem', { name: 'Save a link or a file' }).click();
  const sheet = page.getByTestId('capture-sheet');
  await sheet.getByRole('textbox', { name: 'Text' }).fill('http://127.0.0.1:9/an-essay-on-shades');
  await expect(sheet.getByTestId('capture-kind')).toHaveText('Reading');
  await sheet.getByTestId('capture-kind').click();
  await page.getByRole('menuitem', { name: 'Reading' }).click();
  await sheet.getByTestId('capture-save').click();
  await expect(page.getByRole('status')).toContainText('Saved');
  const saved = (await newest()).find((i) => i.url?.endsWith('/an-essay-on-shades'))!;
  const { item } = await apiGet(srv.url, `/api/items/${saved.id}`);
  expect(item.type).toBe('link');
  expect(item.frontmatter).not.toHaveProperty('kind');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the save window, Ask and the graph fit', async ({ page }) => {
    await withModel(page);
    await page.goto(srv.url + '/library');
    await expect(page.locator('.library-tile').first()).toBeVisible();
    await pasteText(page, 'Felt on the ceiling, cork on the wall.');
    await page.getByTestId('capture-details-toggle').click();
    await expect(page.getByTestId('capture-details')).toBeVisible();
    expect(await page.locator('.cap-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const save = (await page.getByTestId('capture-save').boundingBox())!;
    expect(save.x + save.width).toBeLessThanOrEqual(390);
    expect(save.y + save.height).toBeLessThanOrEqual(844);
    await page.keyboard.press('Escape');

    await page.goto(srv.url + '/chat?id=old');
    await expect(page.getByTestId('chat-log')).toContainText('The low one.');
    const form = (await page.locator('.ask-form').boundingBox())!;
    expect(form.y + form.height).toBeLessThanOrEqual((await page.getByTestId('tabbar').boundingBox())!.y);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    await page.goto(`${srv.url}/library?view=graph`);
    await expect(page.getByTestId('graph-canvas')).toBeVisible();
    expect((await page.getByTestId('graph-canvas').boundingBox())!.height).toBeGreaterThan(380);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
