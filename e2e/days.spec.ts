// The days: today's note is made once and loses nothing, the page around it, week and month, the calendar beside
// the page, and what happens at midnight.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addDays, dayOf, dayTitle } from '../packages/core/src/days.ts';
import { homeBaseLibrary } from './home-base.ts';
import { apiGet, blockInternet, startCabinet, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;
const NOW = dayOf(new Date());
const daily = (day: string) => join(lib.dir, 'notes', 'Daily', `${day}.md`);
/** The text of a day's note, without its frontmatter. */
const written = (day: string) => (existsSync(daily(day)) ? readFileSync(daily(day), 'utf8').split('\n---\n').slice(1).join('\n---\n').trim() : null);
const notesOf = (day: string) => readdirSync(join(lib.dir, 'notes', 'Daily')).filter((f) => f.startsWith(day));
const send = (method: string, path: string, json: unknown) =>
  fetch(srv.url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.json();
  });
const editor = (page: Page) => page.getByTestId('day-note').locator('.cm-content');

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  srv = await startCabinet(lib.dir);
});
test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});
test.beforeEach(async ({ page }) => blockInternet(page));

test('a day has no note until something is typed, and then one', async ({ page }) => {
  const day = addDays(NOW, -40);
  await page.goto(`${srv.url}/day/${day}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dayTitle(day));
  await editor(page).click();
  await page.waitForTimeout(900);
  expect(written(day)).toBeNull();

  // On and on while it is being made.
  const text = 'Rain all morning. The paper dried flat under two books, and the glue held.';
  await editor(page).pressSequentially(text, { delay: 25 });
  await expect.poll(() => written(day)).toBe(text);
  await expect(editor(page)).toHaveText(text);
  expect(notesOf(day)).toHaveLength(1);

  await page.reload();
  await expect(editor(page)).toHaveText(text);
  await expect(page.getByTestId('small-month').locator(`[data-day="${day}"]`)).toHaveAttribute('data-busy', 'true');
});

test('two tabs and the phone start the same day at once', async ({ page, context }) => {
  const day = addDays(NOW, -41);
  const other = await context.newPage();
  await Promise.all([page, other].map((p) => p.goto(`${srv.url}/day/${day}`)));
  await editor(page).click();
  await editor(other).click();
  await Promise.all([editor(page).pressSequentially('From the first tab.', { delay: 30 }), editor(other).pressSequentially('From the second tab.', { delay: 30 }), page.waitForTimeout(500).then(() => send('POST', `/api/days/${day}`, { body: 'From the phone.' }))]);
  await expect.poll(() => ['first tab', 'second tab', 'phone'].filter((w) => written(day)?.includes(`From the ${w}.`)).length).toBe(3);
  await page.waitForTimeout(1500);
  expect(notesOf(day)).toHaveLength(1);
  const lines = written(day)!.split('\n').filter(Boolean);
  expect([...lines].sort()).toEqual(['From the first tab.', 'From the phone.', 'From the second tab.']);
  for (const p of [page, other]) await expect(editor(p).locator('.cm-line').filter({ hasText: 'From' })).toHaveCount(3);
  await other.close();
});

test('what an agent adds to today’s note shows up while you write, and nothing is lost', async ({ page }) => {
  await page.goto(`${srv.url}/today`);
  await expect(editor(page)).toContainText('The ribs are sanded.');
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+ArrowUp');
  await page.keyboard.press('End');
  const typing = page.keyboard.type(' The clamps come off at nine, not before, whatever the tin says.', { delay: 40 });
  for (const n of [1, 2, 3]) {
    await page.waitForTimeout(600);
    await send('POST', `/api/tasks?tz=UTC`, { text: `Agent task ${n}`, day: NOW });
  }
  await typing;
  await expect(editor(page)).toContainText('Agent task 3');
  await expect(editor(page).locator('.cm-line').first()).toHaveText('The ribs are sanded. Glue tonight, paper tomorrow if it holds. The clamps come off at nine, not before, whatever the tin says.');
  await expect.poll(() => written(NOW)).toContain('whatever the tin says.');
  for (const n of [1, 2, 3]) expect(written(NOW)!.split(`Agent task ${n}`)).toHaveLength(2);
  await expect(page.getByTestId('conflict-dialog')).toHaveCount(0);

  // Undo takes back your own words, not theirs.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => written(NOW)).not.toContain('whatever the tin says.');
  for (const n of [1, 2, 3]) expect(written(NOW)).toContain(`Agent task ${n}`);
});

test('what was typed before the server could make the note is there the next time', async ({ page }) => {
  const day = addDays(NOW, -42);
  await page.goto(`${srv.url}/day/${day}`);
  await editor(page).click();
  const away = `**/api/days/${day}*`;
  await page.route(away, (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await editor(page).pressSequentially('Written on the train.');
  await expect(page.getByText('Your home server doesn’t answer.')).toBeVisible();
  expect(written(day)).toBeNull();
  // Meanwhile somebody else starts it.
  await page.goto('about:blank');
  await send('POST', `/api/days/${day}`, { body: 'Started at home.' });
  await page.unroute(away);
  await page.goto(`${srv.url}/day/${day}`);
  await expect.poll(() => written(day)).toBe('Started at home.\n\nWritten on the train.');
  await expect(editor(page)).toContainText('Written on the train.');
});

test('deleting a day’s note empties it, and it can be started again', async ({ page }) => {
  const day = addDays(NOW, -43);
  const { item } = await send('POST', `/api/days/${day}`, { body: 'To be deleted.' });
  await page.goto(`${srv.url}/day/${day}`);
  await expect(editor(page)).toContainText('To be deleted.');
  await fetch(`${srv.url}/api/items/${item.id}`, { method: 'DELETE' });
  await expect(editor(page)).not.toContainText('To be deleted.');
  expect(written(day)).toBeNull();
  await editor(page).click();
  await page.keyboard.type('Again.');
  await expect.poll(() => written(day)).toBe('Again.');
});

test('the keys, the bar, the week and the month get you around', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${srv.url}/today`);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText(dayTitle(NOW));
  await page.keyboard.press('ArrowLeft');
  await expect(title).toHaveText(dayTitle(addDays(NOW, -1)));
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(title).toHaveText(dayTitle(addDays(NOW, -2)));
  await page.keyboard.press('t');
  await expect(title).toHaveText(dayTitle(NOW));
  await expect(page).toHaveURL(/\/today$/);

  // While writing they are letters and the cursor.
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.keyboard.type('t');
  await page.keyboard.press('ArrowLeft');
  await expect(title).toHaveText(dayTitle(NOW));
  await page.keyboard.press('Delete');

  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  const yesterday = page.getByTestId('day-page').locator(`section[data-day="${addDays(NOW, -1)}"]`);
  if (await yesterday.count()) await expect(yesterday).toContainText('Lecture four was the good one');

  await page.getByRole('button', { name: 'Month', exact: true }).click();
  const square = page.getByTestId('day-page').locator(`section[data-day="${NOW}"]`);
  await expect(square).toContainText('Daily note');
  await expect(square).toHaveAttribute('data-today', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/day\/.*view=month/);
  await page.keyboard.press('t');
  // Anywhere in the square that is not a line of its own.
  await square.click({ position: { x: 60, y: 12 } });
  await expect(title).toHaveText(dayTitle(NOW));

  // The small month: arrows move between its days, Enter opens one.
  const month = page.getByTestId('small-month');
  await month.locator(`[data-day="${NOW}"]`).focus();
  await page.keyboard.press('ArrowUp');
  await expect(month.locator(`[data-day="${addDays(NOW, -7)}"]`)).toBeFocused();
  await expect(title).toHaveText(dayTitle(NOW));
  await page.keyboard.press('Enter');
  await expect(title).toHaveText(dayTitle(addDays(NOW, -7)));

  await page.getByRole('button', { name: 'Pick a day' }).click();
  await page.getByLabel('Date', { exact: true }).fill('2024-02-29');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('February 29, 2024');
  await page.goto(`${srv.url}/day/2026-02-30`);
  await expect(page.getByText('There is no such day')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a task left from yesterday moves to today', async ({ page }) => {
  const yesterday = addDays(NOW, -1);
  await send('POST', '/api/tasks', { text: 'Return the clamps', day: yesterday });
  await page.goto(`${srv.url}/today`);
  await page.getByRole('button', { name: '1 left from yesterday' }).click();
  await page.getByRole('button', { name: 'Move “Return the clamps” to today' }).click();
  await expect(editor(page)).toContainText('Return the clamps');
  await expect(page.getByRole('button', { name: /left from/ })).toHaveCount(0);
  expect(written(NOW)).toContain('- [ ] Return the clamps');
  expect(written(yesterday)).not.toContain('Return the clamps');

  // And it is one of today's tasks.
  await page.getByRole('button', { name: 'Tasks', exact: true }).click();
  const box = page.getByTestId('day-page').getByRole('checkbox', { name: 'Return the clamps' });
  await box.click();
  await expect.poll(() => written(NOW)).toContain('- [x] Return the clamps');
  await expect(box).toBeChecked();
});

test('links to a day, and the calendar beside the page', async ({ page }) => {
  const day = addDays(NOW, -5);
  await send('POST', '/api/notes', { title: 'Paper samples', kind: 'note', body: `Mina brought these on [[${day}]].` });
  await page.goto(`${srv.url}/day/${day}`);
  await page.getByRole('region', { name: 'Links to this day' }).getByRole('link', { name: 'Paper samples' }).click();
  await expect(page).toHaveURL(/\/notes\//);

  await page.getByRole('button', { name: 'Calendar' }).click();
  const beside = page.getByTestId('beside');
  await beside.getByTestId('small-month').locator(`[data-day="${NOW}"]`).click();
  await expect(beside.getByTestId('picked-day')).toContainText('The ribs are sanded.');
  await expect(page).toHaveURL(/\/notes\//);
  await beside.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(/\/today$/);
});

test('a day beside the page, also when it is on Home already', async ({ page }) => {
  const day = addDays(NOW, 3);
  const beside = page.getByTestId('beside');
  // A day that is linked but has no note yet opens as a day, not as a new note.
  await send('POST', '/api/notes', { title: 'Next bake', kind: 'note', body: `On [[${day}]].` });
  await page.goto(`${srv.url}/notes/next-bake`);
  await page.locator('.cm-content').getByText(day).click({ modifiers: ['ControlOrMeta'] });
  await expect(page).toHaveURL(new RegExp(`/day/${day}$`));
  expect(written(day)).toBeNull();

  await page.goto(srv.url);
  await page.getByTestId('sidebar').getByRole('link', { name: 'Today' }).click({ modifiers: ['Shift'] });
  await expect(beside.getByRole('heading', { name: dayTitle(NOW) })).toBeVisible();
  const home = page.getByTestId('day-note').first().locator('.cm-content');
  const side = beside.locator('.cm-content');
  for (const [where, text] of [
    [home, 'Written on Home.'],
    [side, 'Written beside.'],
    [home, 'And on Home again.'],
  ] as const) {
    await where.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(`\n${text}`);
  }
  for (const text of ['Written on Home.', 'Written beside.', 'And on Home again.']) {
    await expect.poll(() => written(NOW)!.split(text).length - 1).toBe(1);
    await expect(home).toContainText(text);
    await expect(side).toContainText(text);
  }

  await beside.getByRole('button', { name: 'Open in full' }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(beside).toHaveCount(0);
});

test('at midnight the page turns, but not while you are writing', async ({ page }) => {
  const [eve, next] = ['2027-06-30', '2027-07-01'];
  for (const d of [eve, next]) rmSync(daily(d), { force: true });
  await page.clock.install({ time: new Date(2027, 5, 30, 23, 58, 0) });
  await page.goto(`${srv.url}/today`);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText(dayTitle(eve));
  await editor(page).click();
  await page.keyboard.type('Almost done with');
  await page.clock.runFor(180_000);
  await expect(page.getByText('It’s Thursday now.')).toBeVisible();
  await page.keyboard.type(' the last panel.');
  await expect(title).toHaveText(dayTitle(eve));
  await page.getByRole('button', { name: 'Go to Thursday' }).click();
  await expect(title).toHaveText(dayTitle(next));
  await expect(editor(page)).not.toContainText('Almost done');
  await page.clock.runFor(2000);
  await expect.poll(() => written(eve)).toBe('Almost done with the last panel.');
  expect(written(next)).toBeNull();
  const { note } = await apiGet(srv.url, `/api/days/${next}?tz=UTC`);
  expect(note).toBeNull();
});
