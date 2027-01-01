import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { simpleGit } from 'simple-git';
import { Library, dayOf, profileFor } from '@cabinet/core';
import { createCabinetMcpServer, type McpDeps } from '../src/server.ts';
import { tempSample } from '../../core/test/helpers.ts';

const ROOT = new URL('../../../', import.meta.url).pathname;
let cleanups: Array<() => unknown> = [];
afterAll(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

const parse = (r: any) => {
  const t = r.content?.[0]?.text ?? '';
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
};

async function memoryClient(defaults?: McpDeps['defaults']) {
  const t = tempSample();
  const lib = await Library.open(t.dir, { git: false });
  const server = createCabinetMcpServer({ lib: () => lib, agent: 'tester', defaults });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  cleanups.push(t.cleanup, () => lib.close(), () => client.close());
  return { client, lib };
}

describe('MCP tools (in-memory client)', () => {
  test('lists the new tool set; memory and project tools are gone', async () => {
    const { client } = await memoryClient();
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(
      [
        ...['add_to_canvas', 'capture', 'create_note', 'delete_canvas', 'delete_item', 'get_canvas', 'get_item', 'get_profile', 'link_items', 'list_canvases', 'list_notes', 'list_recent', 'move_note', 'remove_from_canvas', 'search', 'suggest_profile_edit', 'update_note'],
        ...['add_to_day', 'edit_home', 'edit_kind', 'get_day', 'get_home', 'leave_find', 'list_kinds', 'list_tasks', 'set_fields', 'set_task'],
      ].sort(),
    );
    for (const gone of ['remember', 'recall', 'get_context', 'create_project', 'add_to_project', 'list_projects', 'get_backlinks', 'get_graph']) expect(tools).not.toContain(gone);
    const templates = (await client.listResourceTemplates()).resourceTemplates.map((r) => r.uriTemplate);
    expect(templates).toContain('cabinet://item/{id}');
    expect(client.getInstructions()).toMatch(/personal library/);
    expect(client.getInstructions()).not.toMatch(/remember|list_projects/);
    // Some clients cut instructions and descriptions off at 2 KB. Every tool but the obvious ones is named.
    expect(Buffer.byteLength(client.getInstructions()!)).toBeLessThanOrEqual(2048);
    for (const t of (await client.listTools()).tools) expect(Buffer.byteLength(t.description!), t.name).toBeLessThanOrEqual(2048);
    for (const name of tools.filter((n) => !['link_items', 'list_recent', 'update_note'].includes(n))) expect(client.getInstructions()).toContain(name);
    // The search description tells models when to use it and when not to.
    const search = (await client.listTools()).tools.find((t) => t.name === 'search')!;
    expect(search.description).toMatch(/saved/);
    expect(search.description).toMatch(/Don't use it for general knowledge, coding/);
  });

  test('read tools: search, get_item, list_recent', async () => {
    const { client } = await memoryClient();
    const s = parse(await client.callTool({ name: 'search', arguments: { query: 'flutter echo' } }));
    expect(s.hits[0]).toMatchObject({ slug: 'room-acoustics-primer', matched: 'pdf' });
    const item = parse(await client.callTool({ name: 'get_item', arguments: { ref: '[[japanese-listening-rooms]]' } }));
    expect(item.frontmatter.title).toBeTruthy();
    expect(item.hash).toMatch(/^[0-9a-f]{40}$/);
    expect(item).not.toHaveProperty('projects');
    const recent = parse(await client.callTool({ name: 'list_recent', arguments: { limit: 3 } }));
    expect(recent).toHaveLength(3);
    expect(recent.every((r: any) => r.type !== 'project' && r.type !== 'collection')).toBe(true);
  });

  test('get_profile serves the injectable part; suggest_profile_edit queues a suggestion', async () => {
    const { client, lib } = await memoryClient({ threadTitle: 'Composer redesign' });
    const empty = parse(await client.callTool({ name: 'get_profile', arguments: {} }));
    expect(empty).toMatchObject({ text: '', bytes: 0 });
    profileFor(lib).save(
      `# How Nabil works\n\n## Who I am\nEngineer.\n\n## How I like code and engineering\n- TypeScript first.\n\n## What I'm into right now\n${'Shortcuts. '.repeat(300)}\n`,
      'you',
    );
    const p = parse(await client.callTool({ name: 'get_profile', arguments: {} }));
    expect(p.text).toContain('TypeScript first');
    expect(p.text).not.toContain('Shortcuts');
    expect(p.bytes).toBeLessThanOrEqual(1500);
    expect(p.hash).toMatch(/^[0-9a-f]{40}$/);

    const s = parse(
      await client.callTool({
        name: 'suggest_profile_edit',
        arguments: { section: 'How I like code and engineering', change: 'Show before/after screenshots for UI changes.', reason: 'Asked for it twice' },
      }),
    );
    expect(s.outcome).toBe('suggested');
    const pending = profileFor(lib).suggestions();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ agent: 'tester', threadTitle: 'Composer redesign' });
    // Suggesting never writes the profile.
    expect(profileFor(lib).read()).not.toContain('screenshots');
  });

  test('note folders: create_note files a note, list_notes shows it, move_note moves it', async () => {
    const { client, lib } = await memoryClient();
    const made = parse(await client.callTool({ name: 'create_note', arguments: { title: 'Elasticity', body: '$e = 1$', folder: 'Econ 101/Week 1' } }));
    expect(made.path).toBe('notes/Econ 101/Week 1/elasticity.md');
    const listed = parse(await client.callTool({ name: 'list_notes', arguments: { folder: 'econ 101' } }));
    expect(listed.folders.map((f: any) => [f.folder, f.notes.map((n: any) => n.slug)])).toEqual([['Econ 101', []], ['Econ 101/Week 1', ['elasticity']]]);
    expect((await client.callTool({ name: 'list_notes', arguments: { folder: 'nope' } })).isError).toBe(true);
    const moved = parse(await client.callTool({ name: 'move_note', arguments: { ref: 'elasticity', folder: 'Econ 101' } }));
    expect(moved).toMatchObject({ id: made.id, folder: 'Econ 101' });
    expect(lib.read(made.id).path).toBe('notes/Econ 101/elasticity.md');
  });

  test('write tools: create_note, update_note, link_items, capture', async () => {
    const { client, lib } = await memoryClient();
    const note = parse(await client.callTool({ name: 'create_note', arguments: { title: 'Horn plan', body: 'See [[room-acoustics-primer]] and [[nothing-yet]].' } }));
    expect(note.unresolved_links).toEqual(['nothing-yet']);
    const refused = await client.callTool({ name: 'update_note', arguments: { ref: note.slug, body: 'x' } });
    expect(refused.isError).toBe(true);
    const ok = parse(await client.callTool({ name: 'update_note', arguments: { ref: note.slug, body: 'Version 2', base_hash: note.hash } }));
    const stale = await client.callTool({ name: 'update_note', arguments: { ref: note.slug, body: 'Version 3', base_hash: note.hash } });
    expect(stale.isError).toBe(true);
    expect(parse(stale)).toMatch(/Conflict/);
    expect(lib.read(note.id).body).toBe('Version 2\n');
    await client.callTool({ name: 'update_note', arguments: { ref: note.slug, append: 'Added later.', base_hash: ok.hash } });
    expect(lib.read(note.id).body).toBe('Version 2\n\nAdded later.\n');

    await client.callTool({ name: 'link_items', arguments: { from: note.slug, to: 'room-acoustics-primer', note: 'acoustics too' } });
    expect(lib.read(note.id).body).toContain('- [[room-acoustics-primer]]: acoustics too');

    const cap = parse(await client.callTool({ name: 'capture', arguments: { text: 'A good room sounds smaller than it is.', kind: 'quote' } }));
    expect(cap.slug).toBeTruthy();
    expect(lib.read(cap.id).frontmatter.captured_via).toBe('mcp:tester');
    const res = await client.readResource({ uri: `cabinet://item/${note.id}` });
    expect((res.contents[0] as any).text).toContain('title: Horn plan');
    const missing = await client.callTool({ name: 'get_item', arguments: { ref: 'does-not-exist' } });
    expect(missing.isError).toBe(true);
  });
});

describe('real MCP clients', () => {
  test('stdio: `cabinet mcp` spawned like Claude Code would, writes attributed to the agent', async () => {
    const t = tempSample();
    cleanups.push(t.cleanup);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'apps/cli/src/main.ts'), 'mcp', '--library', t.dir, '--agent', 'claude-code', '--thread-title', 'stdio thread', '--no-ai'],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-test', version: '1' });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.length).toBe(27);
    const s = parse(await client.callTool({ name: 'search', arguments: { query: 'sourdough' } }));
    expect(s.hits.length).toBeGreaterThan(0);
    const note = parse(await client.callTool({ name: 'create_note', arguments: { title: 'Sunday bake', body: 'Bakes on Sundays.' } }));
    await client.callTool({ name: 'edit_home', arguments: { op: 'pin', ref: note.slug } });
    await client.callTool({ name: 'suggest_profile_edit', arguments: { section: 'Who I am', change: 'Bakes bread on Sundays.', reason: 'Mentioned it' } });
    await client.close();
    // the process flushed its git commit on exit
    await new Promise((r) => setTimeout(r, 800));
    expect(existsSync(join(t.dir, note.path))).toBe(true);
    expect(readFileSync(join(t.dir, note.path), 'utf8')).toContain('captured_via: mcp:claude-code');
    const log = await simpleGit(t.dir).log();
    expect(log.all.some((c) => c.author_name === 'agent:claude-code')).toBe(true);
    expect((await simpleGit(t.dir).log({ file: '.cabinet/layout.json' })).latest?.author_name).toBe('agent:claude-code');
    const lib = await Library.open(t.dir, { git: false, watch: false });
    cleanups.push(() => lib.close());
    expect(profileFor(lib).suggestions()[0]).toMatchObject({ agent: 'claude-code', threadTitle: 'stdio thread' });
  }, 30_000);

  test('HTTP: token required; tools work with a bearer token', async () => {
    const { startCabinet } = await import('../../../apps/cli/src/start.ts');
    const t = tempSample();
    const srv = await startCabinet({ library: t.dir, port: 0, ai: false, telegram: false, quiet: true, webDist: null });
    cleanups.push(t.cleanup, () => srv.close());
    const token = srv.ctx.auth.createToken('remote-bot').token;
    const noAuth = await fetch(srv.url + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    expect(noAuth.status).toBe(401);
    const client = new Client({ name: 'http-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.url + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const s = parse(await client.callTool({ name: 'search', arguments: { query: 'listening rooms' } }));
    expect(s.hits.length).toBeGreaterThan(0);
    const profile = parse(await client.callTool({ name: 'get_profile', arguments: {} }));
    expect(profile).toMatchObject({ text: '' });
    const sug = parse(await client.callTool({ name: 'suggest_profile_edit', arguments: { section: 'Who I am', change: 'Remote agent was here.', reason: 'test' } }));
    expect(sug.outcome).toBe('suggested');
    expect(profileFor(srv.ctx.lib).suggestions()[0].agent).toBe('remote-bot');
    // The day goes by the time zone the owner's browser last said.
    const zone = new Date().getUTCHours() < 12 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati';
    await fetch(srv.url + `/api/finds?tz=${zone}`);
    const day = parse(await client.callTool({ name: 'get_day', arguments: {} })).day;
    expect(day).toBe(dayOf(new Date(), zone));
    expect(day).not.toBe(new Date().toISOString().slice(0, 10));
    // Kinds go through the real capture pipeline.
    const idea = parse(await client.callTool({ name: 'capture', arguments: { text: 'A lamp that dims as you read.', kind: 'idea', fields: { next: 'Try a timer plug' } } }));
    expect(srv.ctx.lib.read(idea.id).frontmatter).toMatchObject({ kind: 'idea', stage: 'Up next', next: 'Try a timer plug', captured_via: 'mcp:remote-bot' });
    // Agent tokens can read the profile page but not edit it or accept suggestions.
    const put = await fetch(srv.url + '/api/profile', { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: '# hijack' }) });
    expect(put.status).toBe(403);
    await client.close();
  }, 30_000);
});
