import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiBridge } from '../src/context.ts';
import { startServer, type RunningServer } from '../src/server.ts';

let base: string;
let srv: RunningServer;
/** By a word in the title. */
const ids: Record<string, string> = {};

const get = async (path: string) => (await fetch(srv.url + path)).json() as Promise<any>;
const find = (q: string, more = '') => get(`/api/find?q=${encodeURIComponent(q)}&tz=UTC${more}`);
const titles = async (q: string, more = '') => (await find(q, more)).hits.map((h: any) => h.item.title);

async function make(title: string, kind?: string, more: object = {}) {
  const r = await fetch(`${srv.url}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, kind, ...more }) });
  ids[title] = ((await r.json()) as any).item.id;
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'cabinet-find-api-'));
  srv = await startServer({ library: join(base, 'Cabinet'), port: 0, watch: false, git: false, quiet: true, webDist: null });
  await make('Lamp oil', undefined, { body: 'Keep it away from the stove.' });
  await make('The brass lamp', 'project', { body: 'Needs a new cord.\n\n- [ ] Buy a brass cord\n- [x] Polish the lamp', tags: ['lighting'] });
  await make('Headlamps', 'idea', { body: 'For reading in a tent.' });
  await make('Evening walk', undefined, { body: 'The lamp over the bakery door was on, and the **bread** smelled good.' });
  await make('Sourdough log', undefined, { body: 'Day one: flour and water.', tags: ['baking'] });
  await make('Bench plans', undefined, { body: 'Oak.', folder: 'Workshop' });
});
afterAll(async () => {
  await srv.close();
  rmSync(base, { recursive: true, force: true });
});

describe('/api/find', () => {
  it('puts titles that start with the words first, then words in titles, then texts', async () => {
    expect(await titles('lamp')).toEqual(['Lamp oil', 'The brass lamp', 'Headlamps', 'Evening walk']);
  });

  it('shows the line it was found in, as plain text', async () => {
    const { hits, marks } = await find('bread');
    expect(hits[0].snippet).toContain('and the bread smelled good');
    expect(marks).toEqual(['bread']);
  });

  it('counts every kind, also when it only shows one', async () => {
    const all = await find('lamp');
    expect(all.counts).toMatchObject({ note: 2, project: 1, idea: 1 });
    const one = await find('lamp', '&kind=project');
    expect(one.hits.map((h: any) => h.item.title)).toEqual(['The brass lamp']);
    expect(one.counts).toMatchObject({ note: 2, project: 1, idea: 1 });
    expect((await find('cord', '&kind=project')).counts.task).toBe(1);
    expect(one.tasks).toEqual([]);
  });

  it('finds tasks and folders', async () => {
    const { tasks, counts } = await find('cord');
    expect(tasks.map((t: any) => [t.text, t.item.title])).toEqual([['Buy a brass cord', 'The brass lamp']]);
    expect(counts.task).toBe(1);
    expect((await find('works')).folders).toEqual(['Workshop']);
  });

  it('puts a mistyped letter right, but only when nothing has the words', async () => {
    const r = await find('sourdoguh');
    expect(r.hits.map((h: any) => h.item.title)).toEqual(['Sourdough log']);
    expect(r).toMatchObject({ instead: 'like', marks: ['sourdough'] });
    expect((await find('sourdough')).instead).toBeUndefined();
  });

  it('doesn’t take a short word for the start of another', async () => {
    // The index keeps "ines" as "in" and "one" as "on".
    expect(await titles('ines')).toEqual([]);
    expect(await titles('one')).toEqual(['Sourdough log']);
    expect(await titles('lamp -ines')).toHaveLength(4);
    await make('Coffee', undefined, { body: 'With Inés, who knows about glue.' });
    expect(await titles('Inés')).toEqual(['Coffee']);
    await make('Inès Duarte', 'person');
    expect(await titles('ines')).toEqual(['Inès Duarte']);
    expect(await titles('Inés')).toEqual(['Inès Duarte', 'Coffee']);
    expect((await find('ines bakery')).hits.map((h: any) => h.item.title)).toEqual(['Evening walk']);
  });

  it('finds words in any writing, in texts as well as titles', async () => {
    const said = { Кухня: 'Купил чайник и новый коврик.', 부엌: '주전자와 새 깔개를 샀다.', 台所: 'やかん と 新しい マット', مطبخ: 'اشتريت إبريق الشاي', रसोई: 'नई केतली खरीदी', Cocina: 'Un brasero pequeño.' };
    for (const [title, body] of Object.entries(said)) await make(title, undefined, { body });
    for (const [word, title] of [['чайник', 'Кухня'], ['новый', 'Кухня'], ['кухня', 'Кухня'], ['주전자', '부엌'], ['부엌', '부엌'], ['やかん', '台所'], ['إبريق', 'مطبخ'], ['केतली', 'रसोई'], ['pequeño', 'Cocina'], ['pequeno', 'Cocina']]) {
      expect(await titles(word), word).toEqual([title]);
    }
    expect(await titles('-чайник кухня')).toEqual([]);
  });

  it('falls back to some of the words', async () => {
    const r = await find('oak zeppelin');
    expect(r.instead).toBe('some');
    expect(r.hits.map((h: any) => h.item.title)).toEqual(['Bench plans']);
  });

  it('leaves out what has a word it shouldn’t, and knows what is pinned', async () => {
    expect(await titles('lamp -bakery -#lighting')).toEqual(['Lamp oil', 'Headlamps']);
    await fetch(`${srv.url}/api/layout`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pins: [`item:${ids['Headlamps']}`] }) });
    expect(await titles('is:pinned')).toEqual(['Headlamps']);
  });

  it('starts with what was opened last', async () => {
    await get(`/api/items/${ids['Evening walk']}?open=1`);
    const r = await find('');
    expect(r.hits[0].item.title).toBe('Evening walk');
    expect(r.opened).toBe(1);
  });

  it('asks a model for the rest, and never for what was found already', async () => {
    expect((await get('/api/find/close?q=lamp')).hits).toEqual([]);
    const hit = (title: string, field: string) => ({ item: srv.ctx.lib.index.getSummary(ids[title])!, score: 1, field, snippet: '' });
    srv.ctx.ai = { search: async () => ({ mode: 'hybrid', hits: [hit('Lamp oil', 'semantic'), hit('Sourdough log', 'semantic'), hit('Bench plans', 'content')] }) } as unknown as AiBridge;
    const { hits } = await get('/api/find/close?q=lamp');
    expect(hits.map((h: any) => h.item.title)).toEqual(['Sourdough log']);
    srv.ctx.ai = null;
  });
});
