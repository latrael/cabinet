import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { apiGet, blockInternet, ROOT, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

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

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  page.on('pageerror', (e) => {
    throw e;
  });
});

const SHOTS = process.env.CABINET_NOTES_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name) });
};

/** The folders on the left: the buttons over them, and the tree. */
const folders = (page: Page) => page.getByRole('region', { name: 'Folders and notes' });
const tree = (page: Page) => page.getByTestId('notes-tree');
const tabs = (page: Page) => page.getByTestId('tabs').getByRole('tab');
/** Open the folders with every one unfolded (each test starts in a fresh browser). */
const notes = async (page: Page) => {
  await page.goto(srv.url + '/notes');
  await unfold(page);
};
const unfold = async (page: Page) => {
  await expect(tree(page).getByRole('treeitem').first()).toBeVisible();
  const closed = tree(page).locator('[role="treeitem"][aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
};
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name, exact: true });
/** The note on screen; notes in other tabs are there too, hidden. */
const pane = (page: Page) => page.locator('.nt-pane:not([hidden])');
const editor = (page: Page) => pane(page).getByTestId('notes-editor').locator('.cm-content');
const title = (page: Page) => pane(page).getByTestId('item-title');
const saved = (page: Page) => expect(pane(page).getByText('Saved', { exact: true })).toBeVisible();
/** From the "…" menu of the open page. */
const pageMenu = async (page: Page, entry: string | RegExp) => {
  await pane(page).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: entry }).click();
};
/** A new note opens with its title ready to type; Enter goes on to the text. */
const nameNote = async (page: Page, name: string) => {
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveValue('');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
};
/** Takes the first suggestion, once it is the one meant. The list ignores Enter for a moment after it opens. */
const pick = async (page: Page, name: string) => {
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText(name);
  await page.waitForTimeout(120);
  await page.keyboard.press('Enter');
};
const file = (rel: string) => readFileSync(join(lib.dir, rel), 'utf8');
const menu = async (page: Page, name: string, entry: string | RegExp) => {
  await row(page, name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: entry }).click();
};

test('make folders and notes; they are plain folders and .md files', async ({ page }) => {
  await page.goto(srv.url + '/');
  await page.getByTestId('sidebar').getByRole('link', { name: 'Folders' }).click();
  await expect(page.getByTestId('notes-home')).toBeVisible();

  await page.getByRole('button', { name: 'New folder' }).first().click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Econ 101');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Econ 101')).toBeVisible();
  await menu(page, 'Econ 101', 'New folder inside');
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Week 1');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Week 1')).toBeVisible();
  expect(existsSync(join(lib.dir, 'notes/Econ 101/Week 1'))).toBe(true);

  await menu(page, 'Week 1', 'New note');
  await nameNote(page, 'Elasticity');
  await page.keyboard.type('How much quantity moves when the price does.');
  await saved(page);
  await expect(row(page, 'Elasticity')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => existsSync(join(lib.dir, 'notes/Econ 101/Week 1/elasticity.md'))).toBe(true);
  await expect.poll(() => file('notes/Econ 101/Week 1/elasticity.md')).toContain('How much quantity moves');
  await expect(tabs(page).filter({ hasText: 'Elasticity' })).toHaveAttribute('aria-selected', 'true');
});

test('Markdown is formatted as it is typed, and its marks show at the cursor', async ({ page }) => {
  await notes(page);
  await row(page, 'Elasticity').click();
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\n\n## Formula\nThis is **important** and ==worth remembering==, with $\\varepsilon = 2$ inline.\n\n- first\nsecond\n\n');
  await page.keyboard.type('/equation');
  await pick(page, 'Equation');
  await page.keyboard.type('\\frac{\\Delta Q}{\\Delta P}');
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\n> [!tip] Exam\nAlways draw the graph.\n\n\n');
  await saved(page);
  const body = file('notes/Econ 101/Week 1/elasticity.md');
  expect(body).toContain('- first\n- second');
  expect(body).toContain('$$\n\\frac{\\Delta Q}{\\Delta P}\n$$');
  expect(body).toContain('> [!tip] Exam\n> Always draw the graph.');

  const text = editor(page);
  await expect(text.locator('.cm-l-h2')).toHaveText('Formula');
  await expect(text).not.toContainText('**important**');
  await expect(text.locator('.cm-l-highlight')).toHaveText('worth remembering');
  await expect(text.locator('.katex')).toHaveCount(2);
  await expect(text.locator('.cm-l-callout-title')).toHaveText('Exam');
  await shot(page, 'live.png');
  // The marks come back where the cursor goes.
  await text.locator('.cm-l-h2').click();
  await expect(text.locator('.cm-l-h2')).toHaveText('## Formula');

  await page.keyboard.press('ControlOrMeta+e');
  const reading = pane(page).getByTestId('note-reading');
  await expect(reading.locator('h2')).toHaveText('Formula');
  await expect(reading.locator('.callout-title')).toHaveText('Exam');
  await expect(reading.locator('.katex')).toHaveCount(2);
  await shot(page, 'reading.png');
  await page.keyboard.press('ControlOrMeta+e');
  await expect(text).toBeVisible();
});

test('pictures and PDFs dropped in are stored in the library and shown in place', async ({ page }) => {
  await notes(page);
  await menu(page, 'Week 1', 'New note');
  await nameNote(page, 'Pictures');
  const picture = readdirSync(join(ROOT, 'sample-library/attachments'), { recursive: true }).map(String).find((f) => /\.(png|jpe?g|webp)$/.test(f))!;
  const send = async (path: string, name: string, type: string) => {
    const b64 = readFileSync(path).toString('base64');
    await editor(page).evaluate(
      (el, f) => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      { b64, name, type },
    );
  };
  await send(join(ROOT, 'sample-library/attachments', picture), 'supply curve.png', 'image/png');
  await expect(editor(page).locator('.cm-embed img')).toBeVisible();
  await expect.poll(() => editor(page).locator('.cm-embed img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await send(join(ROOT, 'sample-library/attachments/2026/07/01j2-room-acoustics-primer.pdf'), 'Lecture 1.pdf', 'application/pdf');
  await expect(editor(page).locator('.cm-embed iframe.embed-pdf')).toBeVisible();
  // Nothing opened the capture sheet: the drop was for the note.
  await expect(page.getByTestId('capture-sheet')).toBeHidden();
  await saved(page);
  const refs = [...file('notes/Econ 101/Week 1/pictures.md').matchAll(/!\[\[(attachments\/[^\]]+)\]\]/g)].map((m) => m[1]);
  expect(refs).toHaveLength(2);
  for (const r of refs) expect(existsSync(join(lib.dir, r))).toBe(true);
  await page.keyboard.type('![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n');
  await expect(editor(page).locator('.embed-video iframe')).toHaveAttribute('src', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  await shot(page, 'embeds.png');
});

test('link notes, folders and saved items; missing notes are created from their link', async ({ page }) => {
  await notes(page);
  await folders(page).getByRole('button', { name: 'New note', exact: true }).click();
  await nameNote(page, 'Exam plan');
  await page.keyboard.type('Read [[elas');
  await pick(page, 'Elasticity');
  await page.keyboard.type(' and everything in [[econ 101/we');
  await pick(page, 'Econ 101/Week 1/');
  await page.keyboard.type(', then [[Japanese lis');
  await pick(page, 'Japanese listening rooms');
  await page.keyboard.type(' and [[Consumer surplus]].\n\n![[elasticity#Formula]]\n\n');
  await saved(page);
  expect(file('notes/exam-plan.md')).toContain('Read [[elasticity]] and everything in [[Econ 101/Week 1/]], then [[japanese-listening-rooms]] and [[Consumer surplus]].');

  const text = editor(page);
  await expect(text.locator('.cm-wikilink', { hasText: 'Elasticity' }).first()).toBeVisible();
  // One section of another note, shown in place.
  await expect(text.locator('.embed-note')).toContainText('worth remembering');
  await expect(text.locator('.embed-note')).not.toContainText('How much quantity');
  await expect(text.locator('.cm-wikilink-missing')).toHaveText('Consumer surplus');
  await shot(page, 'links.png');

  await text.locator('.cm-wikilink-missing').click();
  await expect(title(page)).toHaveValue('Consumer surplus');
  await expect(pane(page).getByTestId('backlinks')).toContainText('Exam plan');
  await page.goBack();
  await expect(title(page)).toHaveValue('Exam plan');
  await expect(text.locator('.cm-wikilink-missing')).toHaveCount(0);

  await text.locator('.cm-wikilink-folder').click();
  await expect(page.getByTestId('folder-page')).toContainText('Elasticity');
  await expect(page.getByTestId('folder-page')).toContainText('Exam plan'); // linked from
  await shot(page, 'folder.png');
  await page.goBack();
  await expect(title(page)).toHaveValue('Exam plan');

  await text.locator('.cm-wikilink', { hasText: 'Japanese listening rooms' }).click();
  await expect(page).toHaveURL(/\/(item|notes)\//);
  await expect(page.getByTestId('backlinks').last()).toContainText('Exam plan');
});

test('renaming and moving keep every link working', async ({ page }) => {
  await notes(page);
  await menu(page, 'Econ 101', 'Rename');
  await page.getByRole('textbox', { name: 'Name' }).fill('Microeconomics');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Microeconomics')).toBeVisible();
  await expect.poll(() => file('notes/exam-plan.md')).toContain('[[Microeconomics/Week 1/]]');
  expect(existsSync(join(lib.dir, 'notes/Econ 101'))).toBe(false);

  await menu(page, 'Elasticity', 'Rename');
  await page.getByRole('textbox', { name: 'Name' }).fill('Price elasticity');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Price elasticity')).toBeVisible();
  await expect.poll(() => file('notes/exam-plan.md')).toContain('Read [[price-elasticity]]');
  expect(file('notes/exam-plan.md')).toContain('![[price-elasticity#Formula]]');

  await row(page, 'Exam plan').dragTo(row(page, 'Microeconomics'));
  await expect.poll(() => existsSync(join(lib.dir, 'notes/Microeconomics/exam-plan.md'))).toBe(true);
  await expect(row(page, 'Exam plan')).toHaveAttribute('aria-level', '2');

  await menu(page, 'Exam plan', 'Move to…');
  await page.getByTestId('move-dialog').getByRole('textbox', { name: 'Folder' }).fill('Revision');
  await page.keyboard.press('Enter');
  await expect.poll(() => existsSync(join(lib.dir, 'notes/Revision/exam-plan.md'))).toBe(true);
  await expect(row(page, 'Revision')).toBeVisible();
});

test('tabs keep the place and the undo history of each note', async ({ page }) => {
  await notes(page);
  await row(page, 'Price elasticity').click();
  await expect(title(page)).toHaveValue('Price elasticity');
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('typed by mistake');
  await saved(page);
  await row(page, 'Exam plan').click({ modifiers: ['ControlOrMeta'] });
  await expect(title(page)).toHaveValue('Exam plan');
  const both = [/Price elasticity/, /Exam plan/];
  await expect(tabs(page).filter({ hasText: /Price|Exam/ })).toHaveText(both);
  await tabs(page).filter({ hasText: 'Price elasticity' }).click();
  await editor(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page)).not.toContainText('typed by mistake');
  await saved(page);
  await expect.poll(() => file('notes/Microeconomics/Week 1/price-elasticity.md')).not.toContain('typed by mistake');

  await page.reload();
  await expect(tabs(page).filter({ hasText: /Price|Exam/ })).toHaveText(both);
  await page.getByRole('button', { name: 'Close Price elasticity' }).click();
  await expect(title(page)).toHaveValue('Exam plan');
  await page.getByRole('button', { name: 'Close Exam plan' }).click();
  await expect(title(page)).toHaveCount(0);
  await expect(tabs(page).filter({ hasText: 'Exam plan' })).toHaveCount(0);
});

test('templates: add the starters and start a note from one', async ({ page }) => {
  await notes(page);
  await folders(page).getByRole('button', { name: 'New note from a template' }).click();
  await page.getByRole('menuitem', { name: /starter templates/ }).click();
  await expect(row(page, 'Templates')).toBeVisible();
  await folders(page).getByRole('button', { name: 'New note from a template' }).click();
  await page.getByRole('menuitem', { name: 'Lecture' }).click();
  await nameNote(page, 'Lecture 4');
  await expect(editor(page)).toContainText('Key ideas');
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await expect(editor(page)).toContainText(today);
  await expect.poll(() => existsSync(join(lib.dir, 'notes/lecture-4.md'))).toBe(true);
  await shot(page, 'template.png');
});

test('nothing typed is lost: offline edits, a closed page and edits made elsewhere', async ({ page }) => {
  const path = () => file('notes/lecture-4.md');
  await notes(page);
  await row(page, 'Lecture 4').click();
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');

  // The server is unreachable while typing, and the page is closed before it comes back.
  await page.route('**/api/items/**', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
  await page.keyboard.type('Written on a train.');
  await expect(editor(page).locator('input[type="checkbox"]').last()).toBeVisible(); // the template ends with an empty task
  await expect(pane(page).getByText('Offline, kept on this device')).toBeVisible();
  expect(path()).not.toContain('Written on a train.');
  await page.goto(srv.url + '/library');
  await page.unroute('**/api/items/**');
  await notes(page);
  await row(page, 'Lecture 4').click();
  await expect(editor(page)).toContainText('Written on a train.');
  await expect.poll(path).toContain('Written on a train.');

  // Leaving within the autosave delay.
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Quick exit.');
  await page.getByTestId('sidebar').getByRole('link', { name: 'Library' }).click();
  await expect.poll(path).toContain('Quick exit.');

  // Changed by another editor at the same time: both versions survive.
  await page.goBack();
  await expect(editor(page)).toContainText('Quick exit.');
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Mine.');
  writeFileSync(join(lib.dir, 'notes/lecture-4.md'), path().replace('Quick exit.', 'Theirs.'));
  const dialog = page.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Save mine as a copy' }).click();
  await expect(editor(page)).toContainText('Theirs.');
  await expect(row(page, 'Lecture 4 (my copy)')).toBeVisible();
  const { hits } = await apiGet(srv.url, '/api/search?mode=keyword&q=' + encodeURIComponent('my copy'));
  const copy = await apiGet(srv.url, `/api/items/${hits.find((h: any) => h.item.title === 'Lecture 4 (my copy)').item.id}`);
  expect(copy.item.body).toContain('Quick exit. Mine.');
});

/** A note made through the API, opened on the page. */
const make = async (page: Page, input: { title: string; body?: string; folder?: string }) => {
  const r = await fetch(srv.url + '/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const { item } = (await r.json()) as { item: { id: string; path: string } };
  await page.goto(srv.url + `/notes/${item.id}`);
  await expect(title(page)).toHaveValue(input.title);
  return item;
};
const atEnd = async (page: Page) => {
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
};
/** The server stops answering saves, until the returned function is called. */
const cutOff = async (page: Page) => {
  await page.route('**/api/items/**', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
  return () => page.unroute('**/api/items/**');
};

test('a title typed offline is kept and saved later', async ({ page }) => {
  await make(page, { title: 'Draft title', body: 'Some text.' });
  const url = page.url();
  // Really away: `page.route` doesn't catch what is sent while the page closes.
  await srv.stop();
  await title(page).fill('Better title');
  await page.keyboard.press('Enter');
  await expect(pane(page).getByText('Offline, kept on this device')).toBeVisible();
  // Closed before the server answers, then opened again: it is still there, and still on its way.
  await page.goto('about:blank');
  srv = await startCabinet(lib.dir, srv.port);
  expect(existsSync(join(lib.dir, 'notes/better-title.md'))).toBe(false);
  const back = await cutOff(page);
  await page.goto(url);
  await expect(title(page)).toHaveValue('Better title');
  await back();
  await expect.poll(() => existsSync(join(lib.dir, 'notes/better-title.md'))).toBe(true);
  expect(existsSync(join(lib.dir, 'notes/draft-title.md'))).toBe(false);
  await saved(page);
  await expect(tabs(page).filter({ hasText: 'Better title' })).toBeVisible();
  // Opened by its address, so by itself; the folders are a button away.
  await expect(tree(page)).toBeHidden();
  await pane(page).getByRole('button', { name: 'Show folders' }).click();
  await expect(row(page, 'Better title')).toHaveAttribute('aria-selected', 'true');
  expect(file('notes/better-title.md')).toContain('Some text.');
});

test('undo takes back what you typed and leaves what someone else added', async ({ page }) => {
  const item = await make(page, { title: 'Two writers', body: 'First line.\n\nLast line.' });
  await atEnd(page);
  await page.keyboard.type('\nMine.');
  await saved(page);
  await expect.poll(() => file(item.path)).toContain('Mine.');
  writeFileSync(join(lib.dir, item.path), file(item.path).replace('First line.', 'First line.\n\nTheirs.'));
  await expect(editor(page)).toContainText('Theirs.');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor(page)).not.toContainText('Mine.');
  await expect.poll(() => file(item.path)).not.toContain('Mine.');
  expect(file(item.path)).toContain('First line.\n\nTheirs.\n\nLast line.');
});

test('a note deleted elsewhere while you type can be saved again', async ({ page }) => {
  const item = await make(page, { title: 'Shared', body: 'Start.', folder: 'Group' });
  const back = await cutOff(page);
  await atEnd(page);
  await page.keyboard.type(' My part.');
  await expect(pane(page).getByText('Offline, kept on this device')).toBeVisible();
  await fetch(srv.url + `/api/items/${item.id}`, { method: 'DELETE' });
  await back();
  const gone = page.getByTestId('note-gone');
  await expect(gone).toBeVisible();
  await expect(tabs(page).filter({ hasText: 'Shared' })).toBeVisible();
  await atEnd(page);
  await page.keyboard.type(' And more.');
  // The same after a reload, when there is no note left to show.
  await page.reload();
  await expect(gone).toContainText('Start. My part. And more.');
  await shot(page, 'gone.png');
  await gone.getByRole('button', { name: 'Save as a new note' }).click();
  await expect(title(page)).toHaveValue('Shared');
  await expect(editor(page)).toContainText('Start. My part. And more.');
  await expect(tabs(page).filter({ hasText: 'Shared' })).toHaveCount(1);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cabinet.draft.')))).toEqual([]);

  // Deleting it yourself asks once and leaves nothing behind.
  page.once('dialog', (d) => void d.accept());
  await pageMenu(page, 'Delete');
  await expect(title(page)).toHaveCount(0);
  await expect(tabs(page).filter({ hasText: 'Shared' })).toHaveCount(0);
});

test('two browser tabs on one note keep what each of them typed', async ({ page, context }) => {
  const item = await make(page, { title: 'Two tabs', body: 'Start.' });
  const second = await context.newPage();
  await blockInternet(second);
  await second.goto(srv.url + `/notes/${item.id}`);
  await expect(title(second)).toHaveValue('Two tabs');
  // Cut off inside the page: a route would be lifted as the page closes, and let its last save through.
  for (const p of [page, second]) {
    await p.evaluate(() => {
      const send = window.fetch;
      window.fetch = (to, init) => (init?.method === 'PUT' ? Promise.reject(new TypeError('offline')) : send(to, init));
    });
  }
  await atEnd(page);
  await page.keyboard.type(' From one.');
  await atEnd(second);
  await second.keyboard.type(' From two.');
  await page.close();
  await second.close();

  const third = await context.newPage();
  await blockInternet(third);
  await third.goto(srv.url + `/notes/${item.id}`);
  await expect.poll(() => file(item.path)).toContain('Start. From two.');
  await third.reload();
  const dialog = third.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Save mine as a copy' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => existsSync(join(lib.dir, 'notes/two-tabs-my-copy.md'))).toBe(true);
  expect(file('notes/two-tabs-my-copy.md')).toContain('Start. From one.');
  expect(file(item.path)).toContain('Start. From two.');
});

test('typing right after a conflict is settled is kept, and the copy stays in the folder', async ({ page }) => {
  const item = await make(page, { title: 'Busy', body: 'Start.', folder: 'Group' });
  await atEnd(page);
  await page.keyboard.type(' Mine.');
  writeFileSync(join(lib.dir, item.path), file(item.path).replace('Start.', 'Theirs.'));
  const dialog = page.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  await page.route('**/copy', async (r) => {
    await new Promise((done) => setTimeout(done, 600));
    await r.continue();
  });
  await dialog.getByRole('button', { name: 'Save mine as a copy' }).click();
  await expect(dialog.getByRole('button', { name: 'Keep mine' })).toBeDisabled();
  await expect(dialog).toBeHidden();
  await atEnd(page);
  await page.keyboard.type(' Then this.');
  await expect.poll(() => file(item.path)).toContain('Theirs. Then this.');
  await expect(editor(page)).toHaveText('Theirs. Then this.');
  expect(file('notes/Group/busy-my-copy.md')).toContain('Start. Mine.');
});

test('the delete question counts archived notes and other files', async ({ page }) => {
  const item = await make(page, { title: 'Put away', folder: 'Attic' });
  await fetch(srv.url + `/api/items/${item.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ frontmatter: { status: 'archived' } }) });
  writeFileSync(join(lib.dir, 'notes/Attic/data.csv'), 'a,b\n');
  await notes(page);
  let asked = '';
  page.once('dialog', (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await menu(page, 'Attic', 'Delete');
  await expect.poll(() => asked).toContain('“Attic”, the note in it (archived) and one other file');
  expect(existsSync(join(lib.dir, 'notes/Attic/data.csv'))).toBe(true);
});

test('nothing written in a note can run as a script', async ({ page }) => {
  const body = [
    '<img src=x onerror="window.hacked=1">',
    '![x](javascript:window.hacked=1)',
    '[link](javascript:window.hacked=1)',
    '![[attachments/a" onload="window.hacked=1.png]]',
    '![a" onerror="window.hacked=1](https://x.test/a.png)',
    '<span data-slot="0"></span> $x$',
    '$\\href{javascript:window.hacked=1}{x}$',
    '> [!note] <img src=x onerror="window.hacked=1">',
    '[[a|<img src=x onerror="window.hacked=1">]]',
    '| a |\n| --- |\n| <img src=x onerror="window.hacked=1"> |',
    '<svg onload="window.hacked=1"></svg>',
  ].join('\n\n');
  const r = await fetch(srv.url + '/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Hostile', body }) });
  const { item } = (await r.json()) as { item: { id: string } };
  await page.goto(srv.url + `/notes/${item.id}`);
  const check = async (root: string) => {
    await page.waitForTimeout(300);
    const bad = await page.locator(root).evaluate((el) =>
      [...el.querySelectorAll('*')].flatMap((n) => [...n.attributes].filter((a) => a.name.startsWith('on') || (['href', 'src'].includes(a.name) && /^\s*javascript:/i.test(a.value))).map((a) => `${n.tagName} ${a.name}=${a.value}`)),
    );
    expect(bad).toEqual([]);
    expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
  };
  await expect(title(page)).toHaveValue('Hostile');
  await check('.nt-pane:not([hidden]) .cm-content');
  await pageMenu(page, /^Read/);
  await expect(pane(page).getByTestId('note-reading')).toBeVisible();
  await check('[data-testid="note-reading"]');
});

test('deleting a folder takes its notes and closes their tabs', async ({ page }) => {
  await notes(page);
  await row(page, 'Exam plan').click();
  await expect(title(page)).toHaveValue('Exam plan');
  page.once('dialog', (d) => {
    expect(d.message()).toContain('the note in it');
    void d.accept();
  });
  await menu(page, 'Revision', 'Delete');
  await expect(row(page, 'Revision')).toHaveCount(0);
  await expect(tabs(page).filter({ hasText: 'Exam plan' })).toHaveCount(0);
  expect(existsSync(join(lib.dir, 'notes/Revision'))).toBe(false);
});

test('find notes by name and by what they say', async ({ page }) => {
  await notes(page);
  await page.getByRole('searchbox', { name: 'Find in notes' }).fill('quantity moves');
  const found = page.getByTestId('notes-found');
  await expect(found).toContainText('In the text');
  await expect(found.getByRole('button', { name: /Price elasticity/ })).toBeVisible();
  await found.getByRole('button', { name: /Price elasticity/ }).click();
  await expect(title(page)).toHaveValue('Price elasticity');
});

test('fold the list away to just write, without losing the cursor, and bring it back', async ({ page }) => {
  await notes(page);
  await folders(page).getByRole('button', { name: 'New note', exact: true }).click();
  await nameNote(page, 'Just writing');
  await page.keyboard.type('One');
  await page.getByRole('button', { name: 'Hide folders' }).click();
  await expect(tree(page)).toBeHidden();
  await page.keyboard.type(' two');
  // ⇧⌘\ from inside the text, next to a bracket the editor would otherwise jump to.
  await page.keyboard.type(' (three)');
  await page.keyboard.press('ControlOrMeta+Shift+\\');
  await expect(tree(page)).toBeVisible();
  await page.keyboard.type(' four');
  await expect(editor(page)).toContainText('One two (three) four');
  await saved(page);

  await page.keyboard.press('ControlOrMeta+Shift+\\');
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(tree(page)).toBeHidden();
  await expect(page.getByTestId('sidebar')).toBeHidden();
  await shot(page, 'just-writing.png');
  await page.reload();
  await expect(editor(page)).toContainText('One two (three) four');
  await expect(tree(page)).toBeHidden();
  await expect(page.getByTestId('notes-list-resize')).toBeHidden();

  // From the keyboard, the focus goes from one button to the other.
  await page.getByRole('button', { name: 'Show folders' }).focus();
  await page.keyboard.press('Enter');
  await expect(tree(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide folders' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Show folders' })).toBeFocused();
  await page.keyboard.press('Enter');
});

test('the list’s edge drags to resize it and to fold it, all in one go', async ({ page }) => {
  await notes(page);
  const list = folders(page);
  const width = async () => Math.round((await list.boundingBox())?.width ?? 0);
  const edge = page.getByTestId('notes-list-resize');
  expect(await width()).toBe(236);
  const h = (await edge.boundingBox())!;
  const x = h.x + h.width / 2;
  await page.mouse.move(x, 400);
  await page.mouse.down();
  await page.mouse.move(x + 100, 400, { steps: 5 });
  await expect.poll(width).toBe(336);
  await page.mouse.move(x - 240, 400, { steps: 5 });
  await expect(list).toBeHidden();
  await page.mouse.move(x + 60, 400, { steps: 5 });
  await expect.poll(width).toBe(296);
  await page.mouse.up();
  await page.reload();
  await expect.poll(width).toBe(296);
  await edge.dblclick();
  await expect.poll(width).toBe(236);
});

test('on a phone: the list, then the note, and back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(srv.url + '/notes');
  await expect(tree(page)).toBeVisible();
  await shot(page, 'phone-tree.png');
  await row(page, 'Lecture 4').click();
  await expect(tree(page)).toBeHidden();
  await expect(editor(page)).toContainText('Theirs.');
  await shot(page, 'phone-note.png');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.getByRole('button', { name: 'Folders' }).click();
  await expect(tree(page)).toBeVisible();
});
