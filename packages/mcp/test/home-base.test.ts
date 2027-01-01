// Kinds, fields, days, tasks, Home and finds over a real MCP client.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BLOCK_TYPES, DEFAULT_KINDS, Library, MAX_FINDS, addDays, dayOf, type Frontmatter, type LibraryEvent } from '@cabinet/core';
import { PRINTS } from '../src/fields.ts';
import { ICONS } from '../src/kinds.ts';
import { createCabinetMcpServer, type McpDeps } from '../src/server.ts';
import { tempDir } from '../../core/test/helpers.ts';

let cleanups: Array<() => unknown> = [];
afterAll(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

/** Far enough from UTC that the day is another one there for most of the day, whichever way the clock stands. */
const ZONE = new Date().getUTCHours() < 12 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati';
const TODAY = dayOf(new Date(), ZONE);

async function setup(opts: { git?: boolean; deps?: Partial<McpDeps> } = {}) {
  const t = tempDir();
  const lib = await Library.open(t.dir, { git: opts.git ?? false, debounceMs: 60_000 });
  lib.state.set('timeZone', ZONE);
  const server = createCabinetMcpServer({ lib: () => lib, agent: 'tester', ...opts.deps });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  cleanups.push(t.cleanup, () => lib.close(), () => client.close());
  const raw = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  /** What a refused call says. */
  const refused = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    expect(r.isError, `${name} should refuse ${JSON.stringify(args)}`).toBe(true);
    return r.content[0].text;
  };
  const note = (title: string, frontmatter: Record<string, unknown> = {}, body = '', tags: string[] = []) => lib.create({ type: 'note', title, body, tags, frontmatter: frontmatter as Partial<Frontmatter> });
  return { client, lib, dir: t.dir, call, refused, note };
}

describe('kinds', () => {
  test('list_kinds: fields, options and how many there are', async () => {
    const { call, note } = await setup();
    note('Paper lantern', { kind: 'project', stage: 'Active' });
    const { kinds } = await call('list_kinds');
    expect(kinds.map((k: any) => k.id)).toEqual(DEFAULT_KINDS.map((k) => k.id));
    expect(kinds[0]).toMatchObject({ id: 'project', items: 1, group_by: 'stage', fields: expect.arrayContaining([{ id: 'stage', label: 'Status', type: 'select', options: ['Active', 'Parked', 'Done'] }, { id: 'people', label: 'People', type: 'items', kind: 'person' }]) });
  });

  test('edit_kind adds a kind, and changes one without losing what isn’t mentioned', async () => {
    const { call, lib, note } = await setup();
    const { added } = await call('edit_kind', { name: 'Recipe', icon: 'chef-hat', color: 'orange', fields: [{ label: 'Course', options: ['Main', { name: 'Dessert', color: 'pink' }] }, { label: 'Cooked on', type: 'date' }] });
    expect(added).toMatchObject({ id: 'recipe', plural: 'Recipes', folder: 'Recipes', group_by: 'course', fields: [{ id: 'course', type: 'select', options: ['Main', 'Dessert'] }, { id: 'cooked_on', type: 'date' }] });
    expect(lib.kinds()).toHaveLength(DEFAULT_KINDS.length + 1);

    const before = lib.kinds().find((k) => k.id === 'project')!;
    const { changed } = await call('edit_kind', { kind: 'Projects', fields: [{ id: 'stage', options: ['Waiting', { name: 'parked', color: 'red' }] }, { label: 'Budget', type: 'number' }] });
    expect(changed.fields.map((f: any) => f.id)).toEqual([...before.fields.map((f) => f.id), 'budget']);
    const after = lib.kinds().find((k) => k.id === 'project')!;
    expect(after.fields[0].options).toEqual([{ name: 'Active', color: 'green' }, { name: 'Parked', color: 'red' }, { name: 'Done', color: 'blue' }, { name: 'Waiting', color: 'purple' }]);
    expect({ ...after, fields: 0 }).toEqual({ ...before, fields: 0 });
    // Naming all of them sets the order.
    await call('edit_kind', { kind: 'project', fields: [{ id: 'stage', options: ['Active', 'Waiting', 'Parked', 'Done'] }] });
    expect(lib.kinds().find((k) => k.id === 'project')!.fields[0].options!.map((o) => o.name)).toEqual(['Active', 'Waiting', 'Parked', 'Done']);

    note('Old shed', { kind: 'project', stage: 'Parked' });
    const r = await call('edit_kind', { kind: 'project', remove_fields: ['budget'], fields: [{ id: 'stage', remove_options: ['Parked'] }] });
    expect(r.note).toMatch(/1 item still has stage: Parked/);
    expect(r.changed.fields.map((f: any) => f.id)).not.toContain('budget');
  });

  test('edit_kind says what is wrong and changes nothing', async () => {
    const { call, refused, lib } = await setup();
    expect(await refused('edit_kind', { kind: 'porject', color: 'red' })).toMatch(/no kind called “porject”. Kinds: project, idea.* To add it, pass name/);
    expect(await refused('edit_kind', { name: 'Projects' })).toMatch(/already is a kind.*kind: "project"/);
    expect(await refused('edit_kind', {})).toMatch(/Say which kind/);
    expect(await refused('edit_kind', { name: 'Recipe', icon: 'pizza' })).toMatch(/no icon called “pizza”. Icons: box/);
    expect(await refused('edit_kind', { name: 'Recipe', color: 'beige' })).toMatch(/color/);
    expect(await refused('edit_kind', { name: 'Recipe', fields: [{ id: 'status', label: 'Status' }] })).toMatch(/already used by Cabinet/);
    expect(await refused('edit_kind', { name: 'Recipe', fields: [{ label: 'Course', type: 'select' }] })).toMatch(/needs options/);
    expect(await refused('edit_kind', { kind: 'project', group_by: 'next' })).toMatch(/has to be a select field/);
    expect(await refused('edit_kind', { kind: 'project', fields: [{ id: 'next', options: ['A'] }] })).toMatch(/Only select fields/);
    expect(lib.kindsDoc().hash).toBe('');
    const { hash } = await call('list_kinds');
    await call('edit_kind', { kind: 'idea', color: 'teal', base_hash: hash });
    expect(await refused('edit_kind', { kind: 'idea', color: 'blue', base_hash: hash })).toMatch(/Conflict.*Nothing was changed/);
    expect(lib.kinds().find((k) => k.id === 'idea')!.color).toBe('teal');
  });

  test('icons, prints and block types are the ones the app has', () => {
    const web = (file: string) => readFileSync(new URL(`../../../apps/web/src/lib/${file}`, import.meta.url), 'utf8');
    const icons = /KIND_ICONS[^{]*\{([\s\S]*?)\n\};/.exec(web('icons.ts'))![1];
    expect([...icons.matchAll(/^\s*'?([a-z0-9-]+)'?: /gm)].map((m) => m[1]).sort()).toEqual([...ICONS].sort());
    expect([...web('pictures.ts').matchAll(/\{ id: '(\w+)', title/g)].map((m) => m[1])).toEqual(PRINTS);
  });
});

describe('items of a kind', () => {
  test('create_note: the kind’s folder, the first stage, and fields as the app writes them', async () => {
    const { call, lib } = await setup();
    const mina = await call('create_note', { title: 'Mina Okafor', body: '', kind: 'person', fields: { last_talked: 'yesterday' } });
    const made = await call('create_note', { title: 'Paper lantern', body: '- [ ] Glue the ribs due:2026-12-31', kind: 'Projects', fields: { next: 'Glue the ribs', people: ['Mina Okafor'] } });
    expect(made).toMatchObject({ path: 'notes/Projects/paper-lantern.md', kind: 'project' });
    expect(lib.read(made.id).frontmatter).toMatchObject({ kind: 'project', stage: 'Active', next: 'Glue the ribs', people: ['[[mina-okafor]]'], captured_via: 'mcp:tester' });
    expect(lib.read(mina.id).frontmatter.last_talked).toBe(addDays(TODAY, -1));
    const item = await call('get_item', { ref: '[[paper-lantern|The lantern]]' });
    expect(item).toMatchObject({ kind: 'project', fields: { stage: 'Active', next: 'Glue the ribs' }, tasks: [{ task: 'Glue the ribs', done: false, due: '2026-12-31' }] });
    // Without a kind it is a note, as before.
    expect(await call('create_note', { title: 'Plain', body: 'x' })).toMatchObject({ path: 'notes/plain.md' });
    expect(lib.find('plain')!.frontmatter.kind).toBeUndefined();
  });

  test('wrong kinds, fields and options are answered with the right ones', async () => {
    const { refused, lib, note } = await setup();
    note('Glue tests');
    const make = (a: object) => refused('create_note', { title: 'X', body: '', ...a });
    expect(await make({ kind: 'hobby' })).toMatch(/no kind called “hobby”. Kinds: project/);
    expect(await make({ kind: 'day' })).toMatch(/add_to_day/);
    expect(await make({ kind: 'project', fields: { stage: 'Sleeping' } })).toMatch(/Options: Active, Parked, Done/);
    expect(await make({ kind: 'project', fields: { owner: 'me' } })).toMatch(/no field “owner”. The fields of Project are stage \(Active, Parked, Done\); next \(text\); people \(items of kind person\)/);
    expect(await make({ kind: 'project', fields: { people: ['glue-tests'] } })).toMatch(/“Glue tests” is a note/);
    expect(await make({ kind: 'project', fields: { people: ['nobody'] } })).toMatch(/No item matches “?"?nobody/);
    expect(await make({ kind: 'project', fields: { link: 'my site' } })).toMatch(/https:/);
    expect(await make({ kind: 'class', fields: { progress: 'most of it' } })).toMatch(/3\/15/);
    expect(await make({ kind: 'person', fields: { last_talked: 'last spring' } })).toMatch(/YYYY-MM-DD/);
    expect(lib.index.list().total).toBe(1);
  });

  test('set_fields changes only what it is given', async () => {
    const { call, refused, lib, note } = await setup();
    const p = note('Turntable', { kind: 'project', stage: 'Active', next: 'Find a belt', mine: 'keep' }, 'The motor runs.\n', ['vinyl']);
    const r = await call('set_fields', { ref: 'turntable', fields: { stage: 'parked', next: null }, cover: 'print:peak', base_hash: p.hash });
    expect(r).toMatchObject({ kind: 'project', fields: { stage: 'Parked' }, tags: ['vinyl'], cover: 'print:peak' });
    const now = lib.read(p.id);
    expect(now.frontmatter).toMatchObject({ stage: 'Parked', mine: 'keep', cover: 'print:peak' });
    expect(now.frontmatter).not.toHaveProperty('next');
    expect(now.body).toBe(p.body);

    expect(await refused('set_fields', { ref: 'turntable', fields: { stage: 'Done' }, base_hash: p.hash })).toMatch(/Conflict/);
    expect(await refused('set_fields', { ref: 'turntable' })).toMatch(/Give a kind/);
    expect(await refused('set_fields', { ref: 'turntable', cover: 'print:nope' })).toMatch(/print:wave/);
    expect(await refused('set_fields', { ref: 'turntable', cover: 'attachments/../AGENTS.md' })).toMatch(/isn't a picture/);

    // Another kind: what no longer fits is pointed out, and leftovers can be cleared.
    const idea = await call('set_fields', { ref: 'turntable', kind: 'idea', tags: ['Old Things'] });
    expect(idea).toMatchObject({ kind: 'idea', tags: ['old-things'], note: expect.stringMatching(/stage still says “Parked”.*Up next, Growing/) });
    await call('set_fields', { ref: 'turntable', fields: { mine: null } });
    expect(lib.read(p.id).frontmatter).not.toHaveProperty('mine');
    expect((await call('set_fields', { ref: 'turntable', kind: null })).kind).toBe('note');
  });

  test('update_note takes kind and fields along with the text', async () => {
    const { call, refused, lib, note } = await setup();
    const n = note('Shared oven', {}, 'One oven.\n');
    await call('update_note', { ref: n.slug, append: 'For the whole street.', kind: 'idea', fields: { stage: 'Growing' } });
    expect(lib.read(n.id)).toMatchObject({ body: 'One oven.\n\nFor the whole street.\n', frontmatter: { kind: 'idea', stage: 'Growing' } });
    expect(await refused('update_note', { ref: n.slug, body: 'x', fields: { stage: 'Filed' }, base_hash: n.hash })).toMatch(/Conflict/);
    expect(await refused('update_note', { ref: n.slug, append: 'x', fields: { stage: 'Active' } })).toMatch(/Options: Up next/);
    expect(lib.read(n.id).body).not.toContain('x\n');
  });

  test('capture: kinds and fields go on what was saved; quote still means a quote', async () => {
    const saved: unknown[] = [];
    let again = false;
    const t = await setup({
      deps: {
        capture: async (input) => {
          saved.push(input.kind);
          const item = again ? t.lib.find('a-listening-hour')! : t.lib.create({ type: input.kind === 'quote' ? 'quote' : 'text', title: input.title, body: input.text, captured_via: input.via, status: 'inbox' }, 'agent:tester');
          return { item, duplicate: again };
        },
      },
    });
    const { call, lib, refused } = t;
    const r = await call('capture', { text: 'One album, lights low.', title: 'A listening hour', kind: 'idea', fields: { next: 'Ask the library' } });
    expect(r).toMatchObject({ kind: 'idea', status: 'inbox', duplicate: false });
    expect(lib.read(r.id).frontmatter).toMatchObject({ type: 'text', kind: 'idea', stage: 'Up next', next: 'Ask the library' });
    const q = await call('capture', { text: 'Less, but better.', title: 'Less', kind: 'quote' });
    expect(lib.read(q.id).frontmatter.kind).toBeUndefined();
    expect(saved).toEqual([undefined, 'quote']);
    // Nothing is saved when the kind is wrong, and what was there already keeps its fields.
    expect(await refused('capture', { text: 'x', kind: 'thing' })).toMatch(/Kinds: project/);
    expect(saved).toHaveLength(2);
    again = true;
    expect(await call('capture', { url: 'https://example.org', kind: 'reading' })).toMatchObject({ duplicate: true, note: expect.stringMatching(/set_fields/) });
    expect(lib.read(r.id).frontmatter.kind).toBe('idea');
  });
});

describe('finding', () => {
  test('search by words, by filters in the query and by arguments', async () => {
    const { call, refused, note, lib } = await setup();
    note('Mina Okafor', { kind: 'person' });
    note('Paper lantern', { kind: 'project', stage: 'Active', people: ['[[mina-okafor]]'] }, 'Washi and bamboo.', ['lighting']);
    note('Turntable', { kind: 'project', stage: 'Parked' }, 'A bamboo arm.', ['vinyl']);
    const gone = note('Bamboo bench', { kind: 'project', stage: 'Active' });
    lib.update(gone.id, { frontmatter: { status: 'archived' } });
    const slugs = async (a: Record<string, unknown>) => (await call('search', a)).hits.map((h: any) => h.slug).sort();

    expect(await slugs({ query: 'kind:project stage:active' })).toEqual(['paper-lantern']);
    expect(await slugs({ kind: 'projects', fields: { stage: 'active' } })).toEqual(['paper-lantern']);
    expect(await slugs({ kind: 'project' })).toEqual(['paper-lantern', 'turntable']);
    expect(await slugs({ kind: 'project', fields: { people: 'Mina Okafor' } })).toEqual(['paper-lantern']);
    expect(await slugs({ tags: ['#Vinyl'] })).toEqual(['turntable']);
    // Words find what was archived too, and it says so.
    expect(await slugs({ query: 'bamboo' })).toEqual(['bamboo-bench', 'paper-lantern', 'turntable']);
    expect(await slugs({ query: 'bamboo #vinyl' })).toEqual(['turntable']);
    expect(await slugs({ query: 'is:archived' })).toEqual(['bamboo-bench']);

    expect(await slugs({ query: 'bamboo -#vinyl -kind:idea' })).toEqual(['bamboo-bench', 'paper-lantern']);
    expect(await slugs({ query: 'kind:project -washi' })).toEqual(['turntable']);
    expect(await slugs({ query: 'kind:project no:people' })).toEqual(['turntable']);
    lib.saveLayout({ pins: ['item:turntable'] });
    expect(await slugs({ query: 'is:pinned' })).toEqual(['turntable']);

    const r = await call('search', { query: 'bamboo status:parked' });
    expect(r.read_as).toEqual({ words: 'bamboo', filters: ['Parked'] });
    expect(r.hits[0]).toMatchObject({ kind: 'project', fields: { stage: 'Parked' }, matched: 'note' });
    expect((await call('search', { kind: 'project', limit: 1 })).total).toBe(2);

    // A filter that can't match says so, or a typo would read as "nothing saved".
    expect((await call('search', { query: 'kind:projct' })).note).toMatch(/kind:projct names no kind.* Kinds: project/);
    expect((await call('search', { query: 'kind:project stage:shipped' })).note).toMatch(/Options: Active, Parked, Done/);
    expect((await call('search', { query: 'bamboo made:someday' })).note).toMatch(/made:someday names no date/);
    expect((await call('search', { query: 'bamboo has:wings' })).note).toMatch(/has:wings names nothing.*tasks/);
    expect(await call('search', { query: 'velvet kind:project' })).not.toHaveProperty('note');

    expect(await refused('search', {})).toMatch(/Give words/);
    expect(await refused('search', { kind: 'projct' })).toMatch(/Kinds: project/);
    expect(await refused('search', { kind: 'project', fields: { stage: 'Growing' } })).toMatch(/Options: Active, Parked, Done/);
    expect(await refused('search', { fields: { mood: 'calm' } })).toMatch(/No field is called “mood”/);
  });

  test('filters apply before the best are picked', async () => {
    const { call, lib, note } = await setup();
    lib.index.transaction(() => {
      for (let i = 0; i < 450; i++) lib.create({ type: 'article', title: `Lantern ${i}`, body: 'lantern lantern lantern' });
    });
    note('Evenings', { kind: 'idea' }, 'Something about a lantern, and much else that has nothing to do with it at all.');
    const { hits } = await call('search', { query: 'lantern kind:idea' });
    expect(hits.map((r: any) => r.title)).toEqual(['Evenings']);
  });

  test('list_recent by kind', async () => {
    const { call, note } = await setup();
    note('Plain');
    note('Shared oven', { kind: 'idea', stage: 'Growing' });
    expect(await call('list_recent', { kind: 'idea' })).toEqual([expect.objectContaining({ slug: 'shared-oven', kind: 'idea', fields: { stage: 'Growing' } })]);
    expect(await call('list_recent')).toHaveLength(2);
  });
});

describe('days and tasks', () => {
  test('a day goes by the owner’s clock', async () => {
    const { call, lib, note } = await setup();
    expect(await call('get_day')).toMatchObject({ day: TODAY, note: null, due: [], made: [] });
    const p = note('Paper lantern', { kind: 'project' }, `- [ ] Glue the ribs due:${addDays(TODAY, -2)}\n- [ ] Cut the paper due:${TODAY}\n`);
    expect(await call('add_to_day', { text: 'The ribs are sanded.' })).toMatchObject({ day: TODAY, slug: TODAY, made: true });
    expect(lib.read(lib.dayNote(TODAY)!.id)).toMatchObject({ path: `notes/Daily/${TODAY}.md`, body: 'The ribs are sanded.\n' });
    await call('add_to_day', { text: '\n- Glue tonight\n\n', day: 'today' });
    const day = await call('get_day', { day: TODAY });
    expect(day.note).toMatchObject({ slug: TODAY, body: 'The ribs are sanded.\n\n- Glue tonight\n' });
    expect(day.made).toEqual([{ slug: p.slug, title: 'Paper lantern', kind: 'project' }]);
    expect(day.due.map((t: any) => t.task)).toEqual(['Cut the paper']);
    expect(day.overdue.map((t: any) => t.task)).toEqual(['Glue the ribs']);
    expect(await call('get_day', { day: 'tomorrow' })).toMatchObject({ day: addDays(TODAY, 1), today: TODAY, note: null });
  });

  test('a day that isn’t one', async () => {
    const { refused, lib } = await setup();
    expect(await refused('get_day', { day: '2026-02-30' })).toMatch(/isn't a day/);
    expect(await refused('add_to_day', { text: 'x', day: 'someday' })).toMatch(/YYYY-MM-DD/);
    expect(await refused('add_to_day', { text: '  ' })).toMatch(/nothing to add/);
    expect(lib.index.list().total).toBe(0);
  });

  test('list_tasks and set_task', async () => {
    const { call, refused, lib, note } = await setup();
    const p = note('Bread club', { kind: 'project', stage: 'Active' }, '- [x] Ask about the oven\n- [ ] Ask six people due:2027-01-03\n- [ ] Borrow baskets\n');
    note('Sourdough log', {}, '- [ ] Borrow baskets\n');

    expect(await call('list_tasks')).toMatchObject({ today: TODAY, total: 3, tasks: [{ task: 'Ask six people', due: '2027-01-03', page: 'bread-club', title: 'Bread club', kind: 'project', line: 1 }, {}, {}] });
    expect((await call('list_tasks', { due_by: '2027-01-03' })).total).toBe(1);
    expect((await call('list_tasks', { due_by: '2027-01-02' })).total).toBe(0);
    expect((await call('list_tasks', { kind: 'project' })).total).toBe(2);
    expect((await call('list_tasks', { page: 'bread-club', done: true })).tasks.map((t: any) => t.task)).toEqual(['Ask about the oven']);
    expect((await call('list_tasks', { page: 'today' })).total).toBe(0);

    // Ticked by its words; the same words on two pages have to be told apart.
    expect(await call('set_task', { task: 'ask six people', done: true })).toMatchObject({ changed: { task: 'Ask six people', done: true, due: '2027-01-03' } });
    expect(await refused('set_task', { task: 'Borrow baskets', done: true })).toMatch(/2 tasks say.*bread-club.*sourdough-log/);
    await call('set_task', { task: 'Borrow baskets', page: 'bread-club', text: 'Borrow three baskets', due: 'tomorrow' });
    expect(lib.read(p.id).body).toBe(`- [x] Ask about the oven\n- [x] Ask six people due:2027-01-03\n- [ ] Borrow three baskets due:${addDays(TODAY, 1)}\n`);
    await call('set_task', { task: 'Borrow three baskets', due: null });
    expect(lib.read(p.id).body).toMatch(/\n- \[ \] Borrow three baskets\n$/);

    // New ones: on a page, and in today's note.
    expect(await call('set_task', { page: 'bread-club', text: '- [ ] Buy rye due:2027-02' })).toMatchObject({ added: { task: 'Buy rye', due: '2027-02', page: 'bread-club', line: 3 } });
    expect(await call('set_task', { text: 'Call Theo', due: '2027-01-02' })).toMatchObject({ added: { task: 'Call Theo', page: TODAY, kind: 'day' } });
    expect(lib.read(lib.dayNote(TODAY)!.id).body).toBe('- [ ] Call Theo due:2027-01-02\n');

    expect(await refused('set_task', {})).toMatch(/Give text/);
    expect(await refused('set_task', { task: 'Call Theo' })).toMatch(/Say what to change/);
    expect(await refused('set_task', { task: 'Call Thea', page: 'today', done: true })).toMatch(/No task says “Call Thea” on that page. Open there: “Call Theo”/);
    expect(await refused('set_task', { text: 'x', due: 'soon' })).toMatch(/isn't a day/);
    expect(await refused('list_tasks', { kind: 'nope' })).toMatch(/Kinds:/);
  });
});

describe('tasks that say the same', () => {
  test('a new one that is done leaves the open one alone', async () => {
    const { call, lib, note } = await setup();
    const p = note('Plants', {}, '- [ ] Water them\n');
    expect(await call('set_task', { page: 'plants', text: 'Water them', done: true })).toMatchObject({ added: { task: 'Water them', done: true, line: 1 } });
    expect(lib.read(p.id).body).toBe('- [ ] Water them\n- [x] Water them\n');
  });
});

describe('Home and the pins', () => {
  const ids = (home: any) => home.columns.map((c: any) => c.blocks.map((b: any) => b.id));

  test('edit_home puts a block where it was asked, and leaves the rest alone', async () => {
    const { call, lib, note } = await setup();
    const p = note('Paper lantern', { kind: 'project' });
    const before = await call('get_home');
    expect(before.columns).toHaveLength(3);

    const added = await call('edit_home', { op: 'add', type: 'kind', set: { kind: 'Classes', view: 'list', where: { stage: 'in progress' } }, column: 1, position: 1 });
    expect(added.added).toBe('kind-1');
    expect(added.columns[0].blocks[0]).toEqual({ id: 'kind-1', type: 'kind', kind: 'class', view: 'list', where: { stage: 'In progress' } });
    expect(ids(added).map((c: string[]) => c.filter((id) => id !== 'kind-1'))).toEqual(ids(before));

    const pages = await call('edit_home', { op: 'add', type: 'pages', set: { title: 'Now', items: ['paper-lantern', 'kind:ideas', 'tasks'] }, column: 4 });
    expect(pages.columns[3]).toMatchObject({ column: 4, blocks: [{ id: 'pages-1', title: 'Now', items: ['item:paper-lantern', 'kind:idea', 'tasks'] }] });
    expect(lib.layoutDoc().layout.home[3].blocks[0].items![0]).toBe(`item:${p.id}`);

    const changed = await call('edit_home', { op: 'change', block: 'pages-1', set: { title: null, items: ['today'] } });
    expect(changed.columns[3].blocks).toEqual([{ id: 'pages-1', type: 'pages', items: ['today'] }]);
    // Another kind in the block: the filter was about the old one.
    expect((await call('edit_home', { op: 'change', block: 'kind-1', set: { kind: 'idea' } })).columns[0].blocks[0]).toEqual({ id: 'kind-1', type: 'kind', kind: 'idea', view: 'list' });

    // The last column goes when its only block moves away.
    const moved = await call('edit_home', { op: 'move', block: 'pages-1', column: 2, position: 2 });
    expect(moved.columns).toHaveLength(3);
    expect(ids(moved)[1].slice(0, 3)).toEqual(['banner', 'pages-1', 'today']);
    const removed = await call('edit_home', { op: 'remove', block: 'pages-1', base_hash: moved.hash });
    expect(ids(removed)[1]).toEqual(ids(before)[1]);
  });

  test('pins, by any name', async () => {
    const { call, refused, lib, note } = await setup();
    const p = note('Paper lantern');
    await call('create_note', { title: 'Elasticity', body: '', folder: 'Econ 101' });
    await call('edit_home', { op: 'pin', ref: 'kind:projects' });
    await call('edit_home', { op: 'pin', ref: 'folder:econ 101' });
    expect((await call('edit_home', { op: 'pin', ref: '[[paper-lantern]]', position: 1 })).pins).toEqual(['item:paper-lantern', 'kind:project', 'folder:Econ 101']);
    expect(lib.layoutDoc().layout.pins[0]).toBe(`item:${p.id}`);
    expect((await call('edit_home', { op: 'unpin', ref: 'kind:project' })).pins).toEqual(['item:paper-lantern', 'folder:Econ 101']);
    expect(await refused('edit_home', { op: 'unpin', ref: 'kind:idea' })).toMatch(/isn't pinned. Pinned: item:paper-lantern/);
    // Deleting something unpins it. What was deleted elsewhere can still be unpinned, by what get_home calls it.
    lib.delete(p.id);
    expect((await call('get_home')).pins).toEqual(['folder:Econ 101']);
    lib.saveLayout({ pins: [`item:${p.id}`, 'folder:Econ 101'] });
    const { pins } = await call('get_home');
    expect(pins[0]).toBe(`item:${p.id}`);
    expect((await call('edit_home', { op: 'unpin', ref: pins[0] })).pins).toEqual(['folder:Econ 101']);
  });

  test('edit_home validates hard', async () => {
    const { call, refused, lib } = await setup();
    const add = (type: string, set?: object, more = {}) => refused('edit_home', { op: 'add', type, set, ...more });
    expect(await add('weather')).toMatch(/type/);
    expect(await add('kind')).toMatch(/needs kind/);
    expect(await add('kind', { kind: 'hobby' })).toMatch(/Kinds: project/);
    expect(await add('kind', { kind: 'project', where: { stage: 'Asleep' } })).toMatch(/Options: Active/);
    expect(await add('kind', { kind: 'project', limit: 500 })).toMatch(/limit/);
    expect(await add('today', { title: 'Hi' })).toMatch(/today block has no title/);
    expect(await add('photo', { src: '/etc/passwd' })).toMatch(/isn't a picture/);
    expect(await add('photo', { src: 'print:wave', size: 3 })).toMatch(/size/);
    expect(await add('pages', { items: [] })).toMatch(/needs items/);
    expect(await add('pages', { items: ['nothing-here'] })).toMatch(/item:<slug>, kind:<id>.*home, today/);
    expect(await add('canvas', { canvas: 'nope' })).toMatch(/No canvas matches/);
    expect(await add('text', { text: '  ' })).toMatch(/needs text/);
    expect(await refused('edit_home', { op: 'add' })).toMatch(new RegExp(BLOCK_TYPES.join(', ')));
    expect(await refused('edit_home', { op: 'move', block: 'nope', column: 1 })).toMatch(/no block “nope” on Home. Blocks: photo-1/);
    expect(await refused('edit_home', { op: 'move', block: 'today' })).toMatch(/Say where/);
    expect(await refused('edit_home', { op: 'change', block: 'today' })).toMatch(/Say in set/);
    expect(await refused('edit_home', { op: 'pin' })).toMatch(/Say in ref/);
    expect(lib.layoutDoc().hash).toBe('');

    const { hash } = await call('get_home');
    await call('edit_home', { op: 'remove', block: 'past', base_hash: hash });
    expect(await refused('edit_home', { op: 'remove', block: 'found', base_hash: hash })).toMatch(/Conflict.*Nothing was changed/);
    await call('edit_home', { op: 'remove', block: 'calendar' });
    await call('edit_home', { op: 'add', type: 'past', column: 4 });
    expect(await add('past', undefined, { column: 5 })).toMatch(/column/);
  });

  test('blocks Cabinet doesn’t know are kept, and can only be moved or removed', async () => {
    const { call, refused, dir } = await setup();
    mkdirSync(join(dir, '.cabinet'), { recursive: true });
    writeFileSync(join(dir, '.cabinet', 'layout.json'), JSON.stringify({ home: [{ width: 1, blocks: [{ id: 'w', type: 'weather', city: 'Oran' }, { id: 't', type: 'today' }] }] }));
    expect(await refused('edit_home', { op: 'change', block: 'w', set: { title: 'x' } })).toMatch(/doesn't know/);
    expect((await call('edit_home', { op: 'move', block: 'w', position: 2 })).columns[0].blocks).toEqual([{ id: 't', type: 'today' }, { id: 'w', type: 'weather', city: 'Oran' }]);
  });
});

describe('finds', () => {
  test('leave_find: shown once, a few at a time, by the agent’s name', async () => {
    const { call, refused, lib, note } = await setup();
    const events: LibraryEvent[] = [];
    lib.on('event', (e) => events.push(e));
    const [a, b, c] = ['Lamp study', 'Window seat', 'Glue tests'].map((t) => note(t));
    lib.linkItems(a.id, c.id);
    const link = { type: 'link', text: 'Both are about light late in the day.', items: [a.slug, b.slug] };
    expect(await call('leave_find', link)).toMatchObject({ left: { type: 'link', items: [a.slug, b.slug] } });
    expect(lib.state.finds('new')).toMatchObject([{ type: 'link', by: 'agent:tester', items: [a.id, b.id], status: 'new' }]);
    expect(events.at(-1)).toMatchObject({ kind: 'finds', author: 'agent:tester' });

    expect(await refused('leave_find', { ...link, items: [b.slug, a.slug] })).toMatch(/shown this before/);
    lib.state.setFindStatus(lib.state.finds('new')[0].id, 'dismissed');
    expect(await refused('leave_find', link)).toMatch(/shown this before/);
    expect(await refused('leave_find', { ...link, items: [a.slug] })).toMatch(/two items/);
    expect(await refused('leave_find', { ...link, items: [a.slug, c.slug] })).toMatch(/linked already/);
    expect(await refused('leave_find', { type: 'next', text: 'Time to pick this up again.' })).toMatch(/Say in items/);
    expect(await refused('leave_find', { type: 'wish', text: 'Something else entirely.' })).toMatch(/type/);

    for (let i = 0; i < MAX_FINDS; i++) await call('leave_find', { type: 'idea', text: `A lamp for shelf number ${i}.` });
    expect(await refused('leave_find', { type: 'idea', text: 'One lamp too many.' })).toMatch(/3 finds already wait/);
  });
});

describe('who did it', () => {
  test('every write is committed under the agent’s name', async () => {
    const { call, lib, note } = await setup({ git: true });
    note('Paper lantern', { kind: 'project', stage: 'Active' }, '- [ ] Glue the ribs\n');
    await lib.git!.flush();
    const paths: string[] = [];
    const commits = async (path: string, name: string, args: Record<string, unknown>) => {
      await call(name, args);
      await lib.git!.flush();
      expect((await lib.git!.log(1, path))[0], `${name} in the history of ${path}`).toMatchObject({ author: 'agent:tester', message: expect.stringMatching(/^agent:tester: /) });
      paths.push(path);
    };
    const project = 'notes/Projects/paper-lantern.md';
    lib.moveNote(lib.find('paper-lantern')!.id, 'Projects');
    await lib.git!.flush();
    await commits(project, 'set_fields', { ref: 'paper-lantern', fields: { stage: 'Done' } });
    await commits(project, 'set_task', { task: 'Glue the ribs', done: true });
    await commits(`notes/Daily/${TODAY}.md`, 'add_to_day', { text: 'It stands up.' });
    await commits('notes/Ideas/second-lantern.md', 'create_note', { title: 'Second lantern', body: '', kind: 'idea' });
    await commits('.cabinet/kinds.json', 'edit_kind', { kind: 'idea', color: 'teal' });
    await commits('.cabinet/layout.json', 'edit_home', { op: 'pin', ref: 'paper-lantern' });
    expect(paths).toHaveLength(6);
  });
});
