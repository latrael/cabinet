import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server.ts';

let base: string;
let srv: RunningServer;
const TZ = 'tz=America/Los_Angeles';

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'cabinet-home-api-'));
  srv = await startServer({
    library: join(base, 'Cabinet'),
    port: 0,
    watch: false,
    git: false,
    quiet: true,
    webDist: null,
  });
});
afterEach(async () => {
  await srv.close();
  rmSync(base, { recursive: true, force: true });
});

async function call(method: string, path: string, json?: unknown, token?: string) {
  const r = await fetch(srv.url + path, {
    method,
    headers: { ...(json ? { 'content-type': 'application/json' } : {}), ...(token && { authorization: `Bearer ${token}` }) },
    body: json ? JSON.stringify(json) : undefined,
  });
  return { status: r.status, body: (await r.json()) as any };
}
const get = async (path: string) => (await call('GET', path)).body;
const make = async (title: string, kind?: string, more: object = {}) =>
  (await call('POST', '/api/notes', { title, kind, ...more })).body.item;

describe('kinds', () => {
  it('makes a new one in its folder, at the first stage', async () => {
    const p = await make('Reading corner', 'project', { fields: { next: 'Measure' } });
    expect(p.path).toBe('notes/Projects/reading-corner.md');
    expect(p.frontmatter).toMatchObject({ kind: 'project', stage: 'Active', next: 'Measure' });
    await make('Plain');
    const k = await get('/api/kinds');
    expect(k.counts).toMatchObject({ project: 1, note: 1 });
    expect(
      (await get('/api/items?kind=project&field.stage=Active')).items.map((i: any) => i.title),
    ).toEqual(['Reading corner']);
    expect((await get('/api/items?kind=project&field.stage=Parked')).total).toBe(0);
    expect((await call('POST', '/api/notes', { title: 'x', kind: 'nope' })).status).toBe(400);
  });

  it('suggests, assigns and takes no for an answer', async () => {
    const a = await make('Idea: Sensors');
    const b = await make('Idea: Lamps');
    expect((await get('/api/kinds')).suggested).toEqual({ idea: 2 });
    await call('POST', '/api/kinds/assign', { ids: [a.id], kind: 'idea' });
    await call('POST', '/api/kinds/assign', { ids: [b.id], refuse: true });
    const k = await get('/api/kinds');
    expect(k.suggested).toEqual({});
    expect(k.counts.idea).toBe(1);
  });

  it('lets an agent change kinds and add them, and only the owner delete one', async () => {
    const { token } = (await call('POST', '/api/settings/tokens', { name: 'sorter' })).body;
    const { kinds } = await get('/api/kinds');
    const fewer = kinds.filter((k: any) => k.id !== 'idea');
    const no = await call('PUT', '/api/kinds', { kinds: fewer }, token);
    expect([no.status, no.body.message]).toEqual([403, expect.stringContaining('“Idea” is missing')]);
    const yes = await call('PUT', '/api/kinds', { kinds: [...kinds.filter((k: any) => k.id !== 'day'), { name: 'Recipe' }] }, token);
    expect(yes.body.kinds.map((k: any) => k.id)).toEqual([...kinds.map((k: any) => k.id).filter((id: string) => id !== 'day'), 'recipe', 'day']);
    expect((await call('PUT', '/api/kinds', { kinds: fewer })).status).toBe(200);
  });

  it('refuses a save on top of someone else’s', async () => {
    const { kinds, hash } = await get('/api/kinds');
    const saved = await call('PUT', '/api/kinds', {
      kinds: [...kinds, { name: 'Recipe' }],
      baseHash: hash,
    });
    expect(saved.body.kinds.map((k: any) => k.id)).toContain('recipe');
    expect((await call('PUT', '/api/kinds', { kinds, baseHash: hash })).status).toBe(409);
  });
});

describe('home', () => {
  it('pins items and says what they are', async () => {
    const p = await make('Reading corner', 'project');
    const { body } = await call('PUT', '/api/layout', { pins: [`item:${p.slug}`, 'today'] });
    expect(body.layout.pins).toEqual([`item:${p.id}`, 'today']);
    expect(body.items[`item:${p.id}`].title).toBe('Reading corner');
    expect(body.layout.home).toHaveLength(3);
  });

  it('adds, finishes and dates tasks', async () => {
    const p = await make('Reading corner', 'project');
    await call('POST', '/api/tasks', { text: 'Measure', itemId: p.id });
    await call('POST', `/api/tasks?${TZ}`, { text: 'Call Sam', due: '2020-01-01' });
    const { tasks } = await get(`/api/tasks/deck?${TZ}`);
    expect(tasks.map((t: any) => t.text)).toEqual(['Call Sam', 'Measure']);
    const t = tasks[1];
    expect(t.item.title).toBe('Reading corner');
    const done = { itemId: t.itemId, line: t.line, text: t.text, done: true };
    expect((await call('PUT', '/api/tasks', done)).status).toBe(200);
    const all = (await get('/api/tasks')).tasks;
    expect(all.find((x: any) => x.text === 'Measure').done).toBe(true);
    const gone = { itemId: t.itemId, line: 0, text: 'gone', done: true };
    expect((await call('PUT', '/api/tasks', gone)).status).toBe(404);
    expect((await call('POST', '/api/tasks', { text: 'x', due: 'soon' })).status).toBe(400);
  });

  it('opens a day without writing anything, and makes the note when asked', async () => {
    expect((await get('/api/days/2026-12-31')).note).toBeNull();
    const made = (await call('POST', '/api/days/2026-12-31', {})).body.item;
    expect(made.title).toBe('December 31, 2026');
    expect((await get('/api/days/2026-12-31')).note.id).toBe(made.id);
    expect(
      (await get('/api/days?from=2026-12-01&to=2026-12-31')).days.map((d: any) => d.day),
    ).toContain('2026-12-31');
    expect((await call('GET', '/api/days/someday')).status).toBe(400);
  });

  it('links two items when their find is kept', async () => {
    const tags = ['paper', 'lighting'];
    const a = await make('Lamp study', undefined, { tags });
    const b = await make('Window seat', undefined, { tags });
    for (let i = 0; i < 6; i++) await make(`Filler ${i}`);
    const { finds } = await get('/api/finds');
    expect(finds[0].items.map((i: any) => i.id).sort()).toEqual([a.id, b.id].sort());
    await call('POST', `/api/finds/${finds[0].id}`, { status: 'kept' });
    expect((await get('/api/finds')).finds).toEqual([]);
    expect(srv.ctx.lib.index.edges().length).toBe(1);
  });
});

describe('the search box', () => {
  it('takes words and filters together', async () => {
    await make('Reading corner', 'project', { body: 'A lamp with warm light' });
    await make('Warm soup', undefined, { body: 'Broth' });
    const titles = async (q: string) =>
      (await get(`/api/find?q=${encodeURIComponent(q)}&${TZ}`)).hits.map((h: any) => h.item.title);
    expect((await titles('warm')).sort()).toEqual(['Reading corner', 'Warm soup']);
    expect(await titles('warm kind:project')).toEqual(['Reading corner']);
    expect(await titles('status:active')).toEqual(['Reading corner']);
    expect(await titles('status:parked')).toEqual([]);
  });
});
