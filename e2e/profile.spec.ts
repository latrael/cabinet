// Profile (PRD §7): the empty state and template, the rendered page with its byte meter,
// editing with a stale-hash conflict, and agents' suggested edits (made over MCP).

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ROOT, apiGet, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof tempLibrary>;
let srv: ServerHandle;
let token: string;

test.beforeAll(async () => {
  lib = tempLibrary();
  const out = spawnSync(process.execPath, [join(ROOT, 'apps/cli/src/main.ts'), 'token', 'profile-bot', '--library', lib.dir], { encoding: 'utf8' });
  token = /cab_[A-Za-z0-9_-]+/.exec(out.stdout)![0];
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => blockInternet(page));

const putProfile = async (text: string) => {
  const cur = await apiGet(srv.url, '/api/profile');
  const r = await fetch(srv.url + '/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, baseHash: cur.hash || undefined }) });
  if (!r.ok) throw new Error(`PUT /api/profile: ${r.status} ${await r.text()}`);
  return r.json();
};

/** One MCP tool call over Streamable HTTP, as an agent in another app would make it. */
async function mcp(name: string, args: Record<string, unknown>) {
  const r = await fetch(srv.url + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await r.json();
  const text = body.result.content[0].text as string;
  if (body.result.isError) throw new Error(text);
  return JSON.parse(text);
}

const editor = (page: Page) => page.getByTestId('profile-editor').locator('.cm-content');

test('an empty profile explains the interview and starts from the template', async ({ page }) => {
  await page.goto(srv.url + '/profile');
  await expect(page.getByText('Every new thread in nabilcode reads this page. Keep it short and true.')).toBeVisible();
  const empty = page.getByTestId('profile-empty');
  await expect(empty).toContainText('profile-interview.md');
  await empty.getByRole('button', { name: 'Start from template' }).click();
  await expect(page.getByTestId('profile-editor')).toBeVisible();
  const p = await apiGet(srv.url, '/api/profile');
  expect(p.exists).toBe(true);
  for (const h of ['## Who I am', '## How I think and build', '## How I like documents and writing', '## How I like code and engineering', '## How I want AI to work with me', "## What I'm into right now"]) {
    expect(p.text).toContain(h);
  }
  await expect(page.getByTestId('no-suggestions')).toBeVisible();
});

test('the page renders the profile under its own title, with the byte meter', async ({ page }) => {
  const view = await putProfile(
    '# How Sam works\n\n## Who I am\nI build small tools for my own library.\n\n## How I like code and engineering\nTypeScript first. Real fixes, not workarounds.\n',
  );
  await page.goto(srv.url + '/profile');
  await expect(page.getByTestId('profile-title')).toHaveText('How Sam works');
  const doc = page.getByTestId('profile-doc');
  await expect(doc).toContainText('I build small tools for my own library.');
  await expect(doc.getByRole('heading', { name: 'How I like code and engineering' })).toBeVisible();
  await expect(page.getByTestId('profile-meter')).toContainText(`Sent to new threads: ${view.injectedBytes.toLocaleString('en-US')} of 1,500 bytes`);
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuenow', String(view.injectedBytes));
});

test('edit and save; a change made meanwhile shows a conflict instead of being overwritten', async ({ page }) => {
  await page.goto(srv.url + '/profile');
  await page.getByTestId('profile-edit').click();
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\nNever add AI attribution to commits.');
  await page.getByTestId('profile-save').click();
  await expect(page.getByTestId('profile-doc')).toContainText('Never add AI attribution to commits.');
  expect((await apiGet(srv.url, '/api/profile')).text).toContain('Never add AI attribution to commits.');

  // Start editing, then the file changes elsewhere.
  await page.getByTestId('profile-edit').click();
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\nMine.');
  const cur = await apiGet(srv.url, '/api/profile');
  await putProfile(cur.text.replace('Real fixes', 'Real fixes always'));
  await page.getByTestId('profile-save').click();
  const conflict = page.getByTestId('profile-conflict');
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: 'Save mine over it' }).click();
  await expect(conflict).toBeHidden();
  await expect(page.getByTestId('profile-doc')).toContainText('Mine.');
});

test('agents suggest edits; accept, edit-then-accept and dismiss them', async ({ page }) => {
  await mcp('suggest_profile_edit', { section: 'How I like code and engineering', change: 'Show before/after screenshots for any UI change.', reason: 'Asked for it twice this week.', thread_title: 'Composer redesign' });
  await mcp('suggest_profile_edit', { section: 'How I like documents and writing', change: 'One-line bullets on resumes.', reason: 'Said so while editing a resume.', thread_title: 'Resume refresh' });
  await mcp('suggest_profile_edit', { section: 'Who I am', change: 'I live on the moon.', reason: 'A guess.' });

  await page.goto(srv.url + '/profile');
  const items = page.getByTestId('profile-suggestion');
  await expect(items).toHaveCount(3);
  const shots = items.filter({ hasText: 'before/after screenshots' });
  await expect(shots).toContainText('“Composer redesign”');
  await expect(shots.locator('ins')).toHaveText('Show before/after screenshots for any UI change.');

  await shots.getByRole('button', { name: 'Accept' }).click();
  await expect(items).toHaveCount(2);
  await expect(page.getByTestId('profile-doc')).toContainText('Show before/after screenshots for any UI change.');

  const resume = items.filter({ hasText: 'resumes' });
  await resume.getByRole('button', { name: 'Edit' }).click();
  await resume.getByRole('textbox', { name: 'Edit the suggested change' }).fill('One-line bullets on resumes; start each with a verb.');
  await resume.getByRole('button', { name: 'Accept edited' }).click();
  await expect(items).toHaveCount(1);
  await expect(page.getByTestId('profile-doc')).toContainText('start each with a verb.');

  await items.filter({ hasText: 'moon' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect(items).toHaveCount(0);
  await expect(page.getByTestId('no-suggestions')).toBeVisible();
  expect((await apiGet(srv.url, '/api/profile')).text).not.toContain('moon');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the profile fits a phone', async ({ page }) => {
    await page.goto(srv.url + '/profile');
    await expect(page.getByTestId('profile-doc')).toBeVisible();
    await page.getByTestId('tabbar').getByRole('button', { name: 'More' }).click();
    await expect(page.getByTestId('sidebar').getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
