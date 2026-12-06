import { expect, test } from '@playwright/test';
import { apiGet, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

const PORT = 4776;
const libraryItemMime = 'application/x-cabinet-library-item';
let library: ReturnType<typeof tempLibrary>;
let server: ServerHandle;

test.beforeAll(async () => {
  library = tempLibrary();
  server = await startCabinet(library.dir, PORT);
});

test.afterAll(async () => {
  await server?.stop();
  library?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
});

test('the folder previews and Continue cards use the same project data', async ({ page }) => {
  for (const [title, status] of [['Empty project', 'active'], ['Finished project', 'done']]) {
    const response = await fetch(server.url + '/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'project', title, frontmatter: { project_status: status } }),
    });
    expect(response.status).toBe(201);
  }

  await page.goto(server.url + '/projects');
  const active = page.getByRole('region', { name: 'Active', exact: true });
  const reading = active.getByRole('link', { name: /^Reading corner 6 items 1 of 3 done Active/ });
  await expect(reading).toBeVisible();
  await expect(reading.locator('.project-folder-sheets')).toHaveAttribute('aria-hidden', 'true');
  await expect(reading.locator('.project-folder-sheet')).toHaveCount(2);
  await expect(reading.locator('.project-folder-sheet').first()).toContainText('the low warm light is the feeling I want');
  await expect(active.getByRole('link', { name: /^Empty project 0 items Active/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Paused' }).getByRole('link', { name: /Sourdough.+Paused/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Finished project/ })).toBeHidden();
  await page.locator('.project-archive summary').click();
  await expect(page.getByRole('link', { name: /^Finished project 0 items Done/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Collections' }).getByRole('link', { name: /Warm light/ })).toBeVisible();

  await page.goto(server.url + '/');
  const continuing = page.getByRole('region', { name: 'Continue' });
  const card = continuing.getByRole('link', { name: /Reading corner/ });
  await expect(card).toContainText('How much sound dampening does a reading corner need?');
  await expect(card).toContainText('1 of 3 done');
  await expect(continuing.getByRole('link', { name: /Sourdough|Finished project/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Revisit' }).locator('time')).not.toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ['/', '/projects']) {
    await page.goto(server.url + path);
    await expect(page.locator('main a[data-item="reading-corner"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  }
});

test('dropping a saved item on the new folder seeds project material', async ({ page }) => {
  const libraryItems = await apiGet(server.url, '/api/items?type=image');
  const { id, title } = libraryItems.items[0];
  await page.goto(server.url + '/projects');
  const dataTransfer = await page.evaluateHandle(({ format, id, title }) => {
    const data = new DataTransfer();
    data.setData(format, JSON.stringify({ id, title }));
    return data;
  }, { format: libraryItemMime, id, title });
  await page.getByTestId('new-project-folder').dispatchEvent('drop', { dataTransfer });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Includes ${title}`);
  await dialog.getByLabel('Title').fill('Project from a saved image');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByTestId('item-title')).toHaveValue('Project from a saved image');
  const project = await apiGet(server.url, `/api/items/${page.url().split('/').at(-1)}`);
  expect(project.outgoing).toEqual(expect.arrayContaining([expect.objectContaining({ targetId: id, kind: 'material' })]));

  await page.goto(server.url + '/library?type=image&view=cards');
  const image = page.locator('main [data-item][draggable="true"]').first();
  const sidebar = page.getByTestId('sidebar-new-project');
  await image.dragTo(sidebar);
  await expect(dialog).toContainText(`Includes ${title}`);
  await page.keyboard.press('Escape');
  await sidebar.click();
  await expect(dialog.getByText(/^Includes /)).toHaveCount(0);
});
