import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addDays, dayOf } from '../packages/core/src/days.ts';
import { blockInternet, startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary } from './home-base.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;
const NOW = dayOf(new Date());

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

const file = (path: string) => readFileSync(join(lib.dir, 'notes', `${path}.md`), 'utf8');
const tasks = (page: Page) => page.getByTestId('tasks-page');
const row = (page: Page, text: string) => tasks(page).getByRole('listitem').filter({ hasText: text });
/** The heading a task is under. */
const under = (page: Page, text: string) =>
  row(page, text).evaluate((el) => {
    let e: Element | null = el;
    while (e && e.tagName !== 'H2') e = e.previousElementSibling;
    return e?.firstChild?.textContent?.trim();
  });

test('every task, by when it is due, ticked and changed with the keyboard', async ({ page }) => {
  await page.goto(`${srv.url}/tasks`);
  await expect(row(page, 'Glue the last three ribs')).toBeVisible();
  expect(await under(page, 'Glue the last three ribs')).toBe('This week');
  expect(await under(page, 'Cut the paper into eight panels')).toBe('No date');

  // From the field for a new one down to the first task, and back.
  const add = tasks(page).getByRole('textbox', { name: /Add a task/ });
  await add.focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Glue the last three ribs').getByRole('checkbox')).toBeFocused();

  // It stays where it was, so the next one is still under it.
  await page.keyboard.press('Space');
  await expect.poll(() => file('Projects/paper-lantern')).toContain('- [x] Glue the last three ribs');
  await expect(row(page, 'Glue the last three ribs').getByRole('checkbox')).toBeChecked();
  expect(await under(page, 'Glue the last three ribs')).toBe('This week');
  await page.keyboard.press('Space');
  await expect.poll(() => file('Projects/paper-lantern')).toContain('- [ ] Glue the last three ribs');

  await page.keyboard.press('Enter');
  await page.keyboard.type(' with rice paste');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Glue the last three ribs with rice paste').getByRole('checkbox')).toBeFocused();
  // Its day stays what it was.
  await expect.poll(() => file('Projects/paper-lantern')).toContain(`- [ ] Glue the last three ribs with rice paste due:${addDays(NOW, 1)}`);

  await page.keyboard.press('Enter');
  await page.keyboard.type(' and more');
  await page.keyboard.press('Escape');
  await expect(row(page, 'with rice paste and more')).toHaveCount(0);

  // After a reload, what was done is with the rest of what was done.
  await row(page, 'Cut the paper').getByRole('checkbox').click();
  await expect.poll(() => file('Projects/paper-lantern')).toContain('- [x] Cut the paper');
  await page.reload();
  await expect(row(page, 'Glue the last three ribs')).toBeVisible();
  await expect(row(page, 'Cut the paper')).toHaveCount(0);
  await tasks(page).getByRole('button', { name: 'Done lately' }).click();
  await expect(row(page, 'Cut the paper')).toBeVisible();
});

test('a task gets another day, and goes there', async ({ page }) => {
  await page.goto(`${srv.url}/tasks`);
  const bread = row(page, 'Ask six people to the first bake');
  await bread.getByRole('button', { name: /^Due/ }).click();
  await page.getByRole('dialog', { name: 'When' }).getByRole('button', { name: /^Today/ }).click();
  await expect.poll(() => under(page, 'Ask six people')).toBe('Today');
  await expect.poll(() => file('Projects/bread-club')).toContain(`first bake due:${NOW}`);

  await bread.getByRole('button', { name: /^Due Today/ }).click();
  await page.getByRole('textbox', { name: 'Type a day' }).fill('2031-05-04');
  await page.keyboard.press('Enter');
  await expect.poll(() => under(page, 'Ask six people')).toBe('Later');
  await expect.poll(() => file('Projects/bread-club')).toContain('first bake due:2031-05-04');

  await bread.getByRole('button', { name: /^Due May 4, 2031/ }).click();
  await page.getByRole('button', { name: 'No date' }).click();
  await expect.poll(() => file('Projects/bread-club')).toMatch(/- \[ \] Ask six people to the first bake\n/);
});

test('a new one goes in today’s note, with the day that was typed', async ({ page }) => {
  await page.goto(`${srv.url}/tasks?new=1`);
  const add = tasks(page).getByRole('textbox', { name: /Add a task/ });
  await expect(add).toBeFocused();
  await expect(page).not.toHaveURL(/new=/);
  await page.keyboard.type('Sweep the porch due:tomorrow');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Sweep the porch')).toBeVisible();
  await expect(add).toBeFocused();
  await expect(add).toHaveValue('');
  expect(await under(page, 'Sweep the porch')).toBe('This week');
  expect(file(`Daily/${NOW}`)).toContain(`- [ ] Sweep the porch due:${addDays(NOW, 1)}`);
});

test('by page, and filtered, in the address', async ({ page }) => {
  await page.goto(`${srv.url}/tasks`);
  await tasks(page).getByRole('button', { name: 'By page' }).click();
  await expect(page).toHaveURL(/view=page/);
  const bread = tasks(page).getByRole('region', { name: 'Neighborhood bread club' });
  await expect(bread.getByRole('listitem')).toHaveCount(3);

  await tasks(page).getByRole('textbox', { name: 'Filter tasks' }).fill('bread baskets');
  await expect(page).toHaveURL(/q=bread/);
  await expect(tasks(page).getByRole('listitem')).toHaveText([/Borrow three more proofing baskets/]);
  await page.reload();
  await expect(tasks(page).getByRole('listitem')).toHaveCount(1);
  await tasks(page).getByRole('textbox', { name: 'Filter tasks' }).fill('nothing like it');
  await expect(tasks(page).getByText('No task like that')).toBeVisible();
  await tasks(page).getByRole('button', { name: 'Show all tasks' }).click();
  await expect(bread).toBeVisible();

  await bread.getByRole('link', { name: 'Neighborhood bread club' }).click();
  await expect(page).toHaveURL(/\/notes\//);
});
