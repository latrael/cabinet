import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { parseMarkdown } from '../packages/core/src/format.ts';
import { materialRefs, parseBoardNotes, parseProject } from '../packages/core/src/project.ts';
import { apiGet, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = tempLibrary();
  srv = await startCabinet(lib.dir, 4813);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => blockInternet(page));

const post = async (path: string, body: unknown) => {
  const response = await fetch(srv.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(response.ok).toBe(true);
  return response.json();
};

function projectFile(name: string) {
  return parseMarkdown(readFileSync(join(lib.dir, 'projects', name + '.md'), 'utf8'));
}

test('board layouts persist and moving between piles edits Material', async ({ page }) => {
  const { item } = await apiGet(srv.url, '/api/items/reading-corner');
  await page.goto(srv.url + `/item/${item.id}`);
  await page.getByRole('button', { name: 'Board', exact: true }).click();
  const board = page.getByTestId('project-board');
  const card = board.locator('[data-board-card="paper-lamp-photo"]');
  await expect(card).toContainText('reference for the glow');
  await expect(card.locator('img')).toHaveAttribute('src', /\/thumbs/);
  await expect(page.getByRole('region', { name: 'Unplaced material' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Project details' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide details' }).click();
  await expect(page.getByRole('complementary', { name: 'Project details' })).toHaveCount(0);
  await board.getByRole('button', { name: 'Zoom to fit' }).click();

  const saved = () => projectFile('reading-corner');
  const positions = () => saved().frontmatter.board as { cards: Record<string, [number, number]> };
  const initial = positions().cards['paper-lamp-photo'];
  await card.focus();
  await card.press('ArrowDown');
  await expect.poll(() => positions().cards['paper-lamp-photo'][1]).toBe(initial[1] + 16);

  const from = (await card.boundingBox())!;
  const to = (await board.locator('[data-board-pile="Acoustics"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => materialRefs(parseProject(saved().body).material).find((e) => e.target === 'paper-lamp-photo')?.section).toBe('Acoustics');
  expect(positions().cards['paper-lamp-photo']).not.toEqual(initial);

  const actual = board.getByRole('button', { name: 'Actual size' });
  await page.keyboard.press('Control+0');
  await expect(actual).toHaveText('100%');
  await page.keyboard.press('Control+-');
  await expect(actual).toHaveText('80%');
  await card.focus();
  const transform = await board.locator('.project-board-plane').evaluate((element) => element.style.transform);
  await card.press('Enter');
  await expect(page.getByTestId('item-title')).toHaveValue('Paper lamp in a dim room');
  await page.keyboard.press('Escape');
  await expect(board).toBeVisible();
  await expect.poll(() => board.locator('.project-board-plane').evaluate((element) => element.style.transform)).toBe(transform);

  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Sections', exact: true }).click();
  await expect(page.locator('[data-section="Acoustics"] [data-entry="paper-lamp-photo"]')).toBeVisible();
});

test('outside additions, library drops, piles and sticky notes keep Markdown authoritative', async ({ page }) => {
  const { item } = await post('/api/items', { type: 'project', title: 'Board fixture' });
  const { item: first } = await post('/api/items', { type: 'note', title: 'Later board addition' });
  const { item: second } = await post('/api/items', { type: 'note', title: 'Board library fixture' });
  await page.goto(srv.url + `/item/${item.id}`);
  await page.getByRole('button', { name: 'Board', exact: true }).click();
  const board = page.getByTestId('project-board');
  await expect(board.locator('[data-board-pile=""]')).toBeVisible();
  await post(`/api/items/${first.id}/project`, { projectId: item.id, section: 'Outside edits' });
  const unplaced = board.getByRole('region', { name: 'Unplaced material' });
  await expect(unplaced).toContainText('Later board addition');
  await unplaced.getByRole('button', { name: 'Place Later board addition in Outside edits' }).click();
  await expect(board.locator('[data-board-card="later-board-addition"]')).toBeVisible();
  await expect(unplaced).toHaveCount(0);

  await board.getByRole('button', { name: 'Pile', exact: true }).click();
  await page.getByLabel('Pile name').fill('Sources');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await board.getByRole('button', { name: 'Rename Sources pile' }).click();
  await page.getByLabel('Pile name').fill('References');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => projectFile('board-fixture').body).toContain('### References');

  await page.getByTestId('toggle-library-panel').click();
  const library = page.getByTestId('board-library-panel');
  await library.getByLabel('Filter board library').fill('Board library fixture');
  const libraryCard = library.getByRole('button', { name: 'Add Board library fixture' });
  await board.getByRole('button', { name: 'Zoom to fit' }).click();
  const pile = board.locator('[data-board-pile="References"]');
  await libraryCard.dragTo(pile);
  await expect.poll(() => materialRefs(parseProject(projectFile('board-fixture').body).material)).toContainEqual(expect.objectContaining({ target: second.slug, section: 'References' }));

  await board.getByRole('button', { name: 'Sticky note' }).click();
  await page.getByLabel('Sticky note text').fill('Line one\nLine two');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  const note = board.locator('[data-board-note]');
  await expect.poll(() => parseBoardNotes(projectFile('board-fixture').body)[0]?.text).toBe('Line one\nLine two');
  await note.getByRole('button', { name: 'Edit sticky note' }).click();
  await page.getByLabel('Sticky note text').fill('Updated note');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => parseBoardNotes(projectFile('board-fixture').body)[0]?.text).toBe('Updated note');
  await page.reload();
  await expect(note).toContainText('Updated note');
  await note.getByRole('button', { name: 'Delete sticky note' }).click();
  await expect.poll(() => parseBoardNotes(projectFile('board-fixture').body)).toEqual([]);
});
