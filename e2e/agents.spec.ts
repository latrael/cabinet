// What an agent changes over MCP shows in the app that is open, without a reload: kinds, pins, tasks and finds.
// The last test is an agent in a process of its own (stdio), which reaches the app through the files.

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { homeBaseLibrary, idOf } from './home-base.ts';
import { ROOT, blockInternet, startCabinet, type ServerHandle } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;
let token: string;

const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

function answer(body: { result: { content: Array<{ text: string }>; isError?: boolean } }) {
  const { text } = body.result.content[0]!;
  if (body.result.isError) throw new Error(text);
  return JSON.parse(text);
}

/** One MCP tool call over Streamable HTTP, as a remote agent would make it. */
async function mcp(name: string, args: Record<string, unknown> = {}) {
  const r = await fetch(srv.url + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify(call(name, args)),
  });
  return answer(await r.json());
}

/** One tool call by a local agent, in a process of its own beside the running server. */
function mcpStdio(name: string, args: Record<string, unknown>) {
  const proc = spawn(process.execPath, [join(ROOT, 'apps/cli/src/main.ts'), 'mcp', '--library', lib.dir, '--agent', 'night-agent', '--no-ai'], {
    env: { ...process.env, CABINET_BLOCK_NETWORK: '1', CABINET_APP_CONFIG: join(lib.dir, '..', 'app.json') },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const send = (m: unknown) => proc.stdin.write(`${JSON.stringify(m)}\n`);
  return new Promise<any>((resolve, reject) => {
    let out = '';
    proc.on('error', reject);
    proc.on('exit', () => reject(new Error(`The agent's process stopped early:\n${out}`)));
    proc.stdout.on('data', (d) => {
      out += d;
      const line = out.split('\n').find((l) => l.includes('"id":1'));
      if (!line?.endsWith('}')) return;
      proc.stdin.end();
      try {
        resolve(answer(JSON.parse(line)));
      } catch (e) {
        reject(e as Error);
      }
    });
    send({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'night-agent', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send(call(name, args));
  });
}

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  // Tokens made from the CLI are read when the server starts.
  const out = spawnSync(process.execPath, [join(ROOT, 'apps/cli/src/main.ts'), 'token', 'helper', '--library', lib.dir], { encoding: 'utf8' });
  token = /cab_[A-Za-z0-9_-]+/.exec(out.stdout)![0];
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  await page.goto(srv.url + '/');
  await expect(page.getByTestId('pins').getByText('Paper lantern')).toBeVisible();
});

test('a new kind, a page of it and its pin appear in the sidebar', async ({ page }) => {
  const kinds = page.getByTestId('kinds');
  await expect(kinds.getByText('Recipes')).toHaveCount(0);

  await mcp('edit_kind', {
    name: 'Recipe',
    plural: 'Recipes',
    icon: 'utensils',
    color: 'red',
    fields: [{ label: 'Stage', type: 'select', options: [{ name: 'To try' }, { name: 'A keeper' }] }],
  });
  await expect(kinds.getByText('Recipes')).toBeVisible();

  const made = await mcp('create_note', { title: 'Rye crackers', kind: 'recipe', fields: { stage: 'A keeper' }, body: 'Thin, salty, gone by Tuesday.\n' });
  await expect(page.getByTestId('count-kind:recipe')).toHaveText('1');
  await kinds.getByRole('button', { name: 'Show Recipes' }).click();
  await expect(kinds.getByText('Rye crackers')).toBeVisible();

  await mcp('edit_home', { op: 'pin', ref: made.slug, position: 1 });
  await expect(page.getByTestId('pins').locator('[data-ref]').first()).toContainText('Rye crackers');
});

test('a task an agent ticks leaves the count, and a find waits behind the bell', async ({ page }) => {
  const count = page.getByTestId('count-tasks');
  await expect(count).toHaveText(/^\d+$/);
  const before = Number(await count.textContent());
  const [task] = (await mcp('list_tasks', { page: 'paper-lantern' })).tasks;
  await mcp('set_task', { task: task.task, done: true });
  await expect(count).toHaveText(String(before - 1));

  await mcp('leave_find', { type: 'link', text: 'The glue tests answer a question the paper lantern still has open.', items: ['glue-tests', 'paper-lantern'] });
  // Cabinet found something by itself too.
  const waiting = async () => (await (await fetch(srv.url + '/api/finds')).json()).finds.length as number;
  const bell = (n: number) => page.getByTestId('sidebar').getByRole('button', { name: n ? `Found overnight, ${n} new` : 'Found overnight', exact: true });
  const finds = await waiting();
  await bell(finds).click();
  const found = page.getByRole('dialog', { name: 'Found overnight' }).getByRole('listitem').filter({ hasText: 'The glue tests answer a question' });
  await expect(found).toContainText('from helper');
  await found.getByRole('button', { name: 'Link them' }).click();
  await expect(bell(finds - 1)).toBeVisible();
  const notes = await mcp('get_item', { ref: 'glue-tests' });
  expect(JSON.stringify([notes.links, notes.backlinks])).toContain('paper-lantern');
});

test('what a local agent does in its own process shows up too', async ({ page }) => {
  const pins = page.getByTestId('pins');
  await expect(pins.locator(`[data-ref="item:${idOf('bread-club')}"]`)).toHaveCount(0);
  await mcpStdio('edit_home', { op: 'pin', ref: 'bread-club' });
  await expect(pins.locator(`[data-ref="item:${idOf('bread-club')}"]`)).toBeVisible();
});
