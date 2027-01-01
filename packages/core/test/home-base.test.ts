import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, appendTask, changeTask, cleanKinds, cleanLayout, dailyFinds, dayOf, dayRange, DEFAULT_KINDS, fieldsOf, ITEM_TYPES, kindIdOf, Library, matchesFind, parseFind, parseProgress, parseTasks, parseWhen, shortTitle, startOfDay, suggestKind, weekNumber } from '../src/index.ts';

const project = DEFAULT_KINDS[0];
const LA = 'America/Los_Angeles';

describe('kinds', () => {
  it('goes by what the item says, then by its type', () => {
    expect(kindIdOf({ type: 'note', kind: 'idea' }, DEFAULT_KINDS)).toBe('idea');
    expect(kindIdOf({ type: 'note', kind: 'gone' }, DEFAULT_KINDS)).toBe('note');
    expect(kindIdOf({ type: 'article' }, DEFAULT_KINDS)).toBe('reading');
    // Projects from older libraries keep their own `kind:` values.
    expect(kindIdOf({ type: 'project', kind: 'learning' }, DEFAULT_KINDS)).toBe('project');
  });

  it('keeps plain data as fields and leaves the keys Cabinet uses out', () => {
    expect(fieldsOf({ id: 'x', title: 'T', stage: 'Active', pages: 12, people: ['[[sam]]'], source: { url: 'u' }, nested: { a: 1 }, empty: '' })).toEqual({ stage: 'Active', pages: 12, people: ['[[sam]]'] });
  });

  it('suggests a kind from the title, the tags or what it was saved as', () => {
    const note = { type: 'note' as const, title: 'Garden sensors', tags: [] as string[] };
    expect(suggestKind({ ...note, title: 'Idea: Garden sensors' }, DEFAULT_KINDS)).toBe('idea');
    expect(suggestKind({ ...note, title: 'Idea area: Gardens' }, DEFAULT_KINDS)).toBe('idea');
    expect(suggestKind({ ...note, tags: ['garden', 'projects'] }, DEFAULT_KINDS)).toBe('project');
    expect(suggestKind({ ...note, category: 'idea' }, DEFAULT_KINDS)).toBe('idea');
    expect(suggestKind(note, DEFAULT_KINDS)).toBeNull();
    expect(suggestKind({ ...note, kind: 'person', tags: ['project'] }, DEFAULT_KINDS)).toBeNull();
    expect(shortTitle('Idea: garden sensors', DEFAULT_KINDS[1])).toBe('Garden sensors');
    expect(shortTitle('Warning: garden sensors', DEFAULT_KINDS[1])).toBe('Warning: garden sensors');
    for (const title of ['Ideas: Garden sensors', 'App idea: Garden sensors', 'Idea - Garden sensors', 'Idea for the garden']) expect(suggestKind({ ...note, title }, DEFAULT_KINDS), title).toBe('idea');
    for (const title of ['Ideal garden: sensors', 'Speed reading: what works', 'Well-read', 'Ideas']) expect(suggestKind({ ...note, title }, DEFAULT_KINDS), title).toBeNull();
    expect(shortTitle('Idea – garden sensors', DEFAULT_KINDS[1])).toBe('Garden sensors');
  });

  it('suggests a kind from the folder a note is in', () => {
    const at = (path: string, more = {}) => suggestKind({ type: 'note', title: 'Garden sensors', tags: [], path, ...more }, DEFAULT_KINDS);
    expect(at('notes/Ideas/garden-sensors.md')).toBe('idea');
    expect(at('notes/Work/Side projects/garden-sensors.md')).toBe('project');
    expect(at('notes/projects/Parked/garden-sensors.md')).toBe('project');
    expect(at('notes/Ideas/2025/garden-sensors.md')).toBe('idea');
    // What is in a project's own folder is about the project; the note named after the folder is the project.
    expect(at('notes/Projects/Garden sensors/meeting.md')).toBeNull();
    expect(at('notes/Projects/Garden sensors/garden-sensors.md')).toBe('project');
    expect(at('notes/Garden/sensors.md')).toBeNull();
    expect(at('notes/Templates/idea.md', { title: 'Idea: ' })).toBeNull();
    expect(at('notes/Templates/idea.md', { tags: ['idea'] })).toBeNull();
    expect(at('notes/Daily/2026-12-31.md', { tags: ['project'] })).toBeNull();
    expect(at('sources/ideas/garden-sensors.md', { type: 'link' })).toBeNull();
    // A kind of the owner's own, kept in a folder with another name.
    expect(suggestKind({ type: 'note', title: 'Lentil soup', tags: [], path: 'notes/Kitchen/Cooked/lentil-soup.md' }, cleanKinds([{ name: 'Recipe', folder: 'Kitchen/Cooked' }], ITEM_TYPES))).toBe('recipe');
  });

  it('cleans kinds from a file and refuses what it can’t use', () => {
    const [recipe] = cleanKinds([{ name: 'Recipe', icon: 'chef-hat', color: 'nope', fields: [{ label: 'Cooked on', type: 'date' }, { label: 'Course', type: 'select', options: ['Main', 'main', 'Dessert'] }], groupBy: 'course' }], ITEM_TYPES);
    expect(recipe).toMatchObject({ id: 'recipe', plural: 'Recipes', color: 'gray', groupBy: 'course' });
    expect(recipe.fields.map((f) => f.id)).toEqual(['cooked_on', 'course']);
    expect(recipe.fields[1].options!.map((o) => o.name)).toEqual(['Main', 'Dessert']);
    expect(cleanKinds([], ITEM_TYPES).map((k) => k.id)).toEqual(['note', 'day']);
    expect(() => cleanKinds([{ name: 'X', fields: [{ id: 'status', label: 'Status' }] }], ITEM_TYPES)).toThrow(/already used/);
    expect(() => cleanKinds([{ name: 'X' }, { name: 'X' }], ITEM_TYPES)).toThrow(/two kinds/);
  });

  it('reads progress', () => {
    expect(parseProgress('1/15')).toEqual([1, 15]);
    expect(parseProgress('3 of 4')).toEqual([3, 4]);
    expect(parseProgress('soon')).toBeNull();
  });
});

describe('tasks', () => {
  const body = ['- [ ] Measure the corner due:2026-12-31', '- [x] Buy paint', '```', '- [ ] not a task', '```', '> [!green] Build order', '> 1. [ ] Sand it', '', '## Content', '- [ ] someone else’s list'].join('\n');

  it('finds checkboxes the owner wrote, in callouts too', () => {
    expect(parseTasks(body)).toEqual([
      { line: 0, text: 'Measure the corner', done: false, due: '2026-12-31' },
      { line: 1, text: 'Buy paint', done: true, due: undefined },
      { line: 6, text: 'Sand it', done: false, due: undefined },
    ]);
  });

  it('changes one and leaves the rest as it was written', () => {
    expect(changeTask(body, { line: 6, text: 'Sand it' }, { done: true })!.split('\n')[6]).toBe('> 1. [x] Sand it');
    const moved = '\n\n' + body;
    expect(changeTask(moved, { line: 0, text: 'Measure the corner' }, { done: true })!.split('\n')[2]).toBe('- [x] Measure the corner due:2026-12-31');
    expect(changeTask(body, { line: 0, text: 'Measure the corner' }, { due: null, text: 'Measure it' })!.split('\n')[0]).toBe('- [ ] Measure it');
    expect(changeTask(body, { line: 0, text: 'gone' }, { done: true })).toBeNull();
  });

  it('adds one where tasks go', () => {
    expect(appendTask('', 'Call Sam', '2027-01')).toBe('- [ ] Call Sam due:2027-01\n');
    expect(appendTask('Hello\n\n- [ ] One\n', 'Two')).toBe('Hello\n\n- [ ] One\n- [ ] Two\n');
    expect(appendTask('## Tasks\n- [ ] One\n\n## Later\nx\n', 'Two')).toBe('## Tasks\n- [ ] One\n- [ ] Two\n\n## Later\nx\n');
    expect(appendTask('Mine\n\n## Content\nTheirs\n', 'Two')).toBe('Mine\n\n- [ ] Two\n\n## Content\nTheirs\n');
  });
});

describe('days', () => {
  it('knows which day it is where the owner lives', () => {
    expect(dayOf('2027-01-01T06:30:00Z', LA)).toBe('2026-12-31');
    expect(startOfDay('2026-12-31', LA)).toBe('2026-12-31T08:00:00Z');
    // The clocks change on this day.
    expect(dayRange('2026-03-08', '2026-03-08', LA)).toEqual(['2026-03-08T08:00:00Z', '2026-03-09T07:00:00Z']);
    expect(weekNumber('2026-12-31')).toBe(53);
    expect(weekNumber('2027-01-04')).toBe(1);
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });
});

describe('the search box', () => {
  const q = (s: string) => parseFind(s, DEFAULT_KINDS, '2026-12-31');
  it('reads filters and keeps the rest as words', () => {
    expect(q('agent wallet status:parked #solana kind:projects')).toMatchObject({ text: 'agent wallet', fields: { stage: 'parked' }, tags: ['solana'], kinds: ['project'] });
    expect(q('status:"up next"')).toMatchObject({ text: '', fields: { stage: 'up next' } });
    expect(q('is:archived https://a.b')).toMatchObject({ text: 'https://a.b', status: 'archived' });
    expect(q('made:dec-23')).toMatchObject({ made: ['2026-12-23', '2026-12-23'] });
    expect(q('note: to self')).toMatchObject({ text: 'note: to self' });
  });
  it('reads dates the way people say them', () => {
    const w = (s: string) => parseWhen(s, '2026-01-10');
    expect(w('december')).toEqual(['2025-12-01', '2025-12-31']);
    expect(w('feb-2026')).toEqual(['2026-02-01', '2026-02-28']);
    expect(w('2026-02')).toEqual(['2026-02-01', '2026-02-28']);
    expect(w('last-month')).toEqual(['2025-12-01', '2025-12-31']);
    expect(w('someday')).toBeNull();
  });
});

describe('layout', () => {
  it('drops what can’t be used and keeps blocks it doesn’t know', () => {
    const l = cleanLayout({ pins: ['item:a', 'nope', 'item:a', 'today'], home: [{ blocks: [{ type: 'weather', city: 'Oran' }, { type: 'photo', src: 'print:wave', height: 9999 }, null, { type: 'photo', id: 'photo-1' }] }] });
    expect(l.pins).toEqual(['item:a', 'today']);
    expect(l.home[0].blocks.map((b) => [b.id, b.height])).toEqual([['weather-1', undefined], ['photo-1', 900], ['photo-2', undefined]]);
    expect(l.home[0].blocks[0].city).toBe('Oran');
  });
});

describe('the library', () => {
  let root: string;
  let lib: Library;
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'cabinet-home-'));
    lib = await Library.open(root, { git: false });
  });
  afterEach(async () => {
    await lib.close();
    rmSync(root, { recursive: true, force: true });
  });
  const note = (title: string, frontmatter: Record<string, unknown> = {}, body = '', tags: string[] = []) => lib.create({ type: 'note', title, body, tags, frontmatter: frontmatter as never });

  it('lists by kind and field, counts, and finds both after a rebuild', () => {
    note('Reading corner', { kind: 'project', stage: 'Active' });
    note('Old shed', { kind: 'project', stage: 'Parked' });
    note('Plain');
    lib.create({ type: 'article', title: 'Paper lamps' });
    lib.create({ type: 'project', title: 'From before' });
    const names = (q = {}) => lib.ofKind('project', q).items.map((i) => i.title).sort();
    expect(names()).toEqual(['From before', 'Old shed', 'Reading corner']);
    expect(names({ fields: { stage: 'active' } })).toEqual(['Reading corner']);
    expect(lib.kindCounts()).toMatchObject({ project: 3, note: 1, reading: 1, idea: 0 });
    const before = lib.index.dump();
    lib.rebuild();
    expect(lib.index.dump()).toEqual(before);
  });

  it('links through fields, and renaming keeps them', () => {
    const sam = note('Sam Lee');
    const p = note('Reading corner', { kind: 'project', people: [`[[${sam.slug}]]`] });
    expect(lib.index.backlinks(sam.id).map((b) => b.sourceId)).toEqual([p.id]);
    lib.update(sam.id, { frontmatter: { title: 'Samira Lee' } });
    expect(lib.read(p.id).frontmatter.people).toEqual(['[[samira-lee]]']);
    expect(lib.index.backlinks(sam.id)).toHaveLength(1);
  });

  it('keeps kinds in a file, and uses its own when the file is broken', () => {
    expect(lib.kinds()).toBe(DEFAULT_KINDS);
    lib.saveKinds([...DEFAULT_KINDS, { name: 'Recipe' }]);
    expect(JSON.parse(readFileSync(join(root, '.cabinet/kinds.json'), 'utf8')).kinds.at(-1).id).toBe('recipe');
    expect(() => lib.saveKinds(DEFAULT_KINDS, 'you', 'old-hash')).toThrow(/changed somewhere else/);
    note('Soup', { kind: 'recipe' });
    expect(lib.ofKind('recipe').total).toBe(1);
    lib.on('error-log', () => {});
    writeFileSync(join(root, '.cabinet/kinds.json'), '{ oh no');
    expect(lib.kinds()).toBe(DEFAULT_KINDS);
  });

  it('keeps pins and blocks by id, whatever they were given as', () => {
    const p = note('Reading corner', { kind: 'project' });
    lib.saveLayout({ pins: [`item:${p.slug}`, 'kind:project'] });
    expect(lib.layoutDoc().layout.pins).toEqual([`item:${p.id}`, 'kind:project']);
    expect(lib.layoutDoc().layout.home.length).toBe(3);
  });

  it('suggests kinds until told no', () => {
    const a = note('Idea: Sensors');
    note('Idea: Lamps');
    expect(lib.kindSuggestions().idea).toHaveLength(2);
    lib.refuseKind([a.id]);
    expect(lib.kindSuggestions().idea.map((i) => i.title)).toEqual(['Idea: Lamps']);
  });

  it('makes a daily note once, and gathers the day', () => {
    const d = lib.ensureDay('2026-12-31');
    expect(d.path).toBe('notes/Daily/2026-12-31.md');
    expect(lib.ensureDay('2026-12-31').id).toBe(d.id);
    expect(() => lib.ensureDay('someday')).toThrow();
    lib.addTask({ day: '2026-12-31' }, 'Call Sam', '2026-12-30');
    lib.create({ type: 'note', title: 'Made that evening', created: '2027-01-01T05:00:00Z' });
    const days = lib.days('2026-12-30', '2026-12-31', LA);
    expect(days.map((x) => [x.day, !!x.note, x.made.map((i) => i.title), x.due.map((t) => t.text)])).toEqual([
      ['2026-12-30', false, [], ['Call Sam']],
      ['2026-12-31', true, ['Made that evening'], []],
    ]);
  });

  it('puts what is due first on deck, then the daily note, then one per project under way', () => {
    note('Active one', { kind: 'project', stage: 'Active' }, '- [ ] A1\n- [ ] A2\n');
    note('Parked one', { kind: 'project', stage: 'Parked' }, '- [ ] P1 due:2027-01-02\n- [ ] P2\n');
    lib.ensureDay('2026-12-30', 'you', '- [ ] D1\n');
    const now = new Date('2026-12-31T20:00:00Z');
    expect(lib.onDeck(10, now, LA).map((t) => t.text)).toEqual(['P1', 'D1', 'A1', 'P2']);
    lib.changeTask(lib.onDeck(1, now, LA)[0], { done: true });
    expect(lib.onDeck(1, now, LA)[0].text).toBe('D1');
  });

  it('finds things that belong together once, and never again after', () => {
    note('Lamp study', {}, '', ['paper', 'lighting']);
    note('Window seat', {}, '', ['paper', 'lighting']);
    for (let i = 0; i < 6; i++) note(`Filler ${i}`);
    const now = new Date('2026-12-31T20:00:00Z');
    const [f, ...rest] = dailyFinds(lib, now, LA);
    expect(f).toMatchObject({ type: 'link', by: 'cabinet' });
    expect(f.text).toContain('both about paper and lighting');
    expect(rest).toEqual([]);
    expect(dailyFinds(lib, now, LA)).toEqual([]);
    lib.state.setFindStatus(f.id, 'dismissed');
    expect(dailyFinds(lib, new Date('2027-01-01T20:00:00Z'), LA)).toEqual([]);
  });

  it('matches what the search box asked for', () => {
    note('Old shed', { kind: 'project', stage: 'Parked' }, '', ['garden']);
    const [item] = lib.ofKind('project').items;
    const ok = (s: string) => matchesFind(item, parseFind(s, lib.kinds(), dayOf(new Date())), lib.kinds());
    expect(ok('status:parked #garden made:today')).toBe(true);
    expect(ok('status:active')).toBe(false);
    expect(ok('kind:idea')).toBe(false);
    expect(project.groupBy).toBe('stage');
  });
});
