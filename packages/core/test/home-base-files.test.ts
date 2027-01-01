// What happens to kinds, Home, days and tasks when files were written by hand, and in a big library.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendTask, buildRecord, cleanKinds, cleanLayout, cleanTime, DEFAULT_KINDS, dayRange, ITEM_TYPES, Library, lookForFinds, parseTasks, startOfDay, type Kind } from '../src/index.ts';
import { tempDir, waitFor } from './helpers.ts';

const LA = 'America/Los_Angeles';
const KINDS = '.cabinet/kinds.json';
const LAYOUT = '.cabinet/layout.json';

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

async function open(files: Record<string, string> = {}, opts: Parameters<typeof Library.open>[1] = { git: false }) {
  const t = tempDir();
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(t.dir, rel)), { recursive: true });
    writeFileSync(join(t.dir, rel), text);
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  const lib = await Library.open(t.dir, opts);
  lib.on('error-log', () => {});
  cleanups.push(t.cleanup, () => lib.close());
  const read = (rel: string) => readFileSync(join(t.dir, rel), 'utf8');
  const note = (title: string, frontmatter: Record<string, unknown> = {}, body = '', tags: string[] = []) => lib.create({ type: 'note', title, body, tags, frontmatter: frontmatter as never });
  return { lib, dir: t.dir, write, read, note };
}

describe('a file with a mistake in it', () => {
  it('is never saved over, and says what to do', async () => {
    for (const broken of ['{ "kinds": [', '{ "kinds": [{ "id": "Not Good", "name": "x" }] }', '[]']) {
      const { lib, read, dir } = await open({ [KINDS]: broken });
      expect(lib.kinds()).toBe(DEFAULT_KINDS);
      expect(() => lib.saveKinds([...DEFAULT_KINDS, { name: 'Recipe' }]), broken).toThrow(/kinds\.json has a mistake in it .*Fix the file or delete it/);
      expect(read(KINDS)).toBe(broken);
      unlinkSync(join(dir, KINDS));
      lib.saveKinds([...DEFAULT_KINDS, { name: 'Recipe' }]);
      expect(read(KINDS)).toContain('"recipe"');
    }
    for (const broken of ['{ "pins": ["home"', '{ "home": "two columns" }', 'null']) {
      const { lib, read } = await open({ [LAYOUT]: broken });
      expect(lib.layoutDoc().layout.home).toHaveLength(3);
      expect(() => lib.saveLayout({ pins: ['home'] }), broken).toThrow(/Home can’t be saved: \.cabinet\/layout\.json/);
      expect(read(LAYOUT)).toBe(broken);
    }
  });

  it('keeps what Cabinet doesn’t know', async () => {
    const kinds = { note: 'mine', kinds: [{ id: 'recipe', name: 'Recipe', plural: 'Recipes', emoji: '🍲', fields: [{ id: 'course', label: 'Course', type: 'select', help: 'When', options: [{ name: 'Main', color: 'red', short: 'M' }] }] }] };
    const layout = { theme: 'quiet', pins: [], home: [{ width: 1, sticky: true, blocks: [{ id: 'a', type: 'today' }] }] };
    const { lib, read } = await open({ [KINDS]: JSON.stringify(kinds), [LAYOUT]: JSON.stringify(layout) });
    lib.saveKinds(lib.kinds().map((k) => (k.id === 'recipe' ? { ...k, color: 'orange' } : k)));
    expect(JSON.parse(read(KINDS))).toMatchObject({ note: 'mine', kinds: [{ id: 'recipe', emoji: '🍲', color: 'orange', fields: [{ help: 'When', options: [{ short: 'M' }] }] }, { id: 'note' }, { id: 'day' }] });
    lib.saveLayout({ pins: ['home'] });
    expect(JSON.parse(read(LAYOUT))).toMatchObject({ theme: 'quiet', pins: ['home'], home: [{ sticky: true }] });
    expect(cleanKinds([{ name: 'Recipe' }], ITEM_TYPES)[0].icon).toBe('circle');
    expect(cleanLayout({ home: [[{ type: 'today' }]] }).home[0]).toEqual({ width: 1, blocks: [{ id: 'today-1', type: 'today' }] });
  });

  it('goes into the history when it was changed while Cabinet was closed', async () => {
    const { lib, dir } = await open({}, { git: true, debounceMs: 60_000 });
    lib.saveKinds([...DEFAULT_KINDS, { name: 'Recipe' }]);
    lib.saveLayout({ pins: ['home'] });
    await lib.close();
    writeFileSync(join(dir, KINDS), readFileSync(join(dir, KINDS), 'utf8').replace('"Recipe"', '"Dish"'));
    unlinkSync(join(dir, LAYOUT));
    const again = await Library.open(dir, { git: true, watch: true, debounceMs: 60_000 });
    cleanups.push(() => again.close());
    await waitFor(() => again.git && existsSync(join(dir, KINDS)));
    await again.git!.flush();
    const [last] = await again.git!.log(1, KINDS);
    expect(last.message).toContain('changes made outside Cabinet');
    expect((await again.git!.log(1, LAYOUT))[0].hash).toBe(last.hash);
  });
});

describe('renaming', () => {
  it('takes pins, blocks and kinds along', async () => {
    const { lib } = await open();
    lib.createFolder('Ideas/Garden');
    const canvas = lib.canvases.create('Main board');
    lib.saveLayout({
      pins: ['folder:Ideas', `canvas:${canvas.slug}`, 'folder:Ideas and more'],
      home: [{ width: 1, blocks: [{ id: 'p', type: 'pages', items: ['folder:ideas/Garden', `canvas:${canvas.slug}`] }, { id: 'c', type: 'canvas', canvas: canvas.slug }] }],
    });
    lib.renameFolder('Ideas', 'Sparks');
    const moved = lib.canvases.rename(canvas.slug, 'Wall');
    const { pins, home } = lib.layoutDoc().layout;
    expect(pins).toEqual(['folder:Sparks', `canvas:${moved.slug}`, 'folder:Ideas and more']);
    expect(home[0].blocks).toMatchObject([{ items: ['folder:Sparks/Garden', `canvas:${moved.slug}`] }, { canvas: moved.slug }]);
    expect(lib.kinds().find((k) => k.id === 'idea')!.folder).toBe('Sparks');
  });

  it('still works when Home has a mistake in it, and writes nothing when nothing names it', async () => {
    const { lib, read, dir } = await open({ [LAYOUT]: '{' });
    lib.createFolder('Trips');
    expect(lib.renameFolder('Trips', 'Travel')).toBe('Travel');
    expect(read(LAYOUT)).toBe('{');
    expect(existsSync(join(dir, KINDS))).toBe(false);
  });
});

describe('Home', () => {
  it('reads what was written by hand as the text it has to be', () => {
    const { home, pins } = cleanLayout({
      pins: ['home', 7, null],
      home: [
        {
          width: 1,
          blocks: [
            { id: 'a', type: 'text', title: 2027, text: 42 },
            { id: 'b', type: 'kind', kind: 'project', view: 'wall', where: { stage: 'Active', year: 2027, tags: ['x'] } },
            { id: 'c', type: 'kind', kind: ['project'], where: 'active' },
            { id: 'd', type: 'picture', src: { url: 'x' }, y: '30' },
          ],
        },
      ],
    });
    expect(pins).toEqual(['home']);
    expect(home[0].blocks[0]).toEqual({ id: 'a', type: 'text', title: '2027', text: '42' });
    expect(home[0].blocks[1]).toEqual({ id: 'b', type: 'kind', kind: 'project', where: { stage: 'Active', year: '2027' } });
    for (const b of home[0].blocks) {
      for (const key of ['title', 'text', 'src', 'kind', 'canvas', 'item', 'view'] as const) expect(['string', 'undefined'], `${b.id} ${key}`).toContain(typeof b[key]);
      expect(['number', 'undefined']).toContain(typeof b.y);
    }
  });

  it('loses the pin of what is deleted', async () => {
    const { lib, note } = await open();
    const lamp = note('Lamp');
    const kept = note('Kept');
    lib.createFolder('Trips/Lisbon');
    const inside = lib.create({ type: 'note', title: 'Packing', body: '', folder: 'Trips/Lisbon' });
    const canvas = lib.canvases.create('Main board');
    lib.saveLayout({ pins: [`item:${lamp.id}`, 'folder:Trips', 'folder:Trips/Lisbon', `item:${inside.id}`, 'folder:Trips 2', `canvas:${canvas.slug}`, `item:${kept.id}`] });
    lib.delete(lamp.id);
    lib.canvases.delete(canvas.slug);
    expect(lib.layoutDoc().layout.pins).toEqual(['folder:Trips', 'folder:Trips/Lisbon', `item:${inside.id}`, 'folder:Trips 2', `item:${kept.id}`]);
    await lib.deleteFolder('Trips');
    expect(lib.layoutDoc().layout.pins).toEqual(['folder:Trips 2', `item:${kept.id}`]);
  });
});

describe('days', () => {
  it('start when they start, also where there is no midnight or two', () => {
    expect(startOfDay('2026-03-08', 'America/Havana')).toBe('2026-03-08T05:00:00Z'); // 00:00 becomes 01:00
    expect(startOfDay('2026-03-09', 'America/Havana')).toBe('2026-03-09T04:00:00Z');
    expect(startOfDay('2026-11-01', 'America/Havana')).toBe('2026-11-01T04:00:00Z'); // 01:00 becomes 00:00
    expect(startOfDay('2026-11-02', 'America/Havana')).toBe('2026-11-02T05:00:00Z');
    expect(startOfDay('2026-09-06', 'America/Santiago')).toBe('2026-09-06T04:00:00Z');
    expect(dayRange('2026-11-01', '2026-11-01', LA)).toEqual(['2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z']);
    expect(startOfDay('2026-12-31', 'Asia/Kolkata')).toBe('2026-12-30T18:30:00Z');
  });

  it('has what was written by hand on the day it says', async () => {
    const at = (created: string) => `---\ntitle: ${JSON.stringify(created)}\ncreated: ${created}\n---\nx\n`;
    const { lib } = await open({
      'notes/a.md': at('2026-12-30'),
      'notes/b.md': at('2026-12-30 21:15'),
      'notes/c.md': at('2026-12-30T12:00:00+02:00'),
      'notes/d.md': at('sometime'),
      'notes/e.md': at('2026-12-31'),
    });
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const days = lib.days('2026-12-30', '2026-12-31', tz);
    expect(days.map((d) => [d.day, d.made.map((i) => i.title).sort()])).toEqual([
      ['2026-12-30', ['2026-12-30', '2026-12-30 21:15', '2026-12-30T12:00:00+02:00']],
      ['2026-12-31', ['2026-12-31']],
    ]);
    // The file keeps what was written.
    expect(lib.read(lib.index.idForPath('notes/a.md')!).created).toBe('2026-12-30');
    expect(cleanTime('2026-12-30T12:00:00+02:00')).toBe('2026-12-30T10:00:00Z');
    expect(cleanTime('sometime')).toBe('sometime');
  });

  it('have one note, whatever else is named after them', async () => {
    const { lib, note } = await open();
    const saved = lib.create({ type: 'article', title: '2026-12-31', slug: '2026-12-31' });
    lib.addTask({ day: '2026-12-31' }, 'One');
    lib.addTask({ day: '2026-12-31' }, 'Two');
    const day = lib.dayNote('2026-12-31')!;
    expect(day.path).toBe('notes/Daily/2026-12-31.md');
    expect(parseTasks(lib.read(day.id).body).map((t) => t.text)).toEqual(['One', 'Two']);
    const link = note('Diary', {}, 'See [[2026-12-31]].');
    expect(lib.index.outgoing(link.id)[0].targetId).toBe(day.id);
    expect(lib.index.list({ type: 'note' }).total).toBe(2);
    expect(lib.read(saved.id).type).toBe('article');
  });

  it('know their note by its name, without a kind and when it is archived', async () => {
    const { lib } = await open({ 'notes/Journal/2026-12-30.md': 'Walked.\n', 'notes/Daily/2026-12-31.md': '---\nkind: day\nstatus: archived\n---\nx\n', 'notes/Templates/2026-12-29.md': 'x\n' });
    expect(lib.days('2026-12-29', '2026-12-31', LA).filter((d) => d.note).map((d) => [d.day, d.note!.path])).toEqual([
      ['2026-12-30', 'notes/Journal/2026-12-30.md'],
      ['2026-12-31', 'notes/Daily/2026-12-31.md'],
    ]);
    expect(lib.ensureDay('2026-12-30').path).toBe('notes/Journal/2026-12-30.md');
    expect(lib.days('2026-12-20', '2027-01-10', LA).flatMap((d) => d.made.map((i) => i.path))).toEqual(['notes/Templates/2026-12-29.md']);
  });
});

describe('tasks', () => {
  it('in something saved are only the owner’s own', () => {
    const body = '- [ ] Mine\n\n## Content\nIntro\n\n## Checklist\n- [ ] Theirs\n\n## Tasks\n- [ ] Theirs too\n';
    expect(parseTasks(body, true).map((t) => t.text)).toEqual(['Mine']);
    expect(parseTasks(body).map((t) => t.text)).toEqual(['Mine', 'Theirs', 'Theirs too']);
    expect(appendTask(body, 'Next', undefined, { saved: true })).toBe(body.replace('- [ ] Mine\n', '- [ ] Mine\n- [ ] Next\n'));
    expect(appendTask('## Timestamps\n- 0:10 hi\n\n## Content\nx\n', 'Next')).toBe('- [ ] Next\n\n## Timestamps\n- 0:10 hi\n\n## Content\nx\n');
    expect(buildRecord('sources/a.md', `---\ntype: article\n---\n${body}`).summary.tasks).toEqual({ open: 1, done: 0 });
    expect(appendTask('', 'Done already', '2026-12', { done: true })).toBe('- [x] Done already due:2026-12\n');
  });

  it('that are open are never crowded out by finished ones', async () => {
    const { lib, note } = await open();
    note('Long list', {}, Array.from({ length: 2500 }, (_, n) => `- [x] Old ${n} due:2020-01-01`).join('\n'));
    note('Short list', {}, '- [ ] Still open\n- [ ] Due later due:2026-12-31\n');
    expect(lib.tasks(new Date('2030-01-01T00:00:00Z')).map((t) => t.text)).toEqual(['Due later', 'Still open']);
    expect(lib.days('2026-12-31', '2026-12-31', LA).flatMap((d) => d.due.map((t) => t.text))).toEqual(['Due later']);
  });
});

describe('kinds', () => {
  it('leave templates out, and know how far older projects are', async () => {
    const { lib } = await open({
      'notes/Templates/project.md': '---\nkind: project\nstage: Active\n---\nx\n',
      'projects/shed.md': '---\ntype: project\ntitle: Shed\nproject_status: paused\n---\nx\n',
      'projects/lamp.md': '---\ntype: project\ntitle: Lamp\n---\nx\n',
      'projects/desk.md': '---\ntype: project\ntitle: Desk\nproject_status: active\nstage: Done\n---\nx\n',
    });
    expect(lib.kindCounts().project).toBe(3);
    const at = (stage: string) => lib.ofKind('project', { fields: { stage } }).items.map((i) => i.title);
    expect([at('active'), at('parked'), at('done')]).toEqual([['Lamp'], ['Shed'], ['Desk']]);
  });
});

describe('finds', () => {
  it('are quick in a big library', async () => {
    const { lib } = await open();
    const kinds: Kind[] = lib.kinds();
    expect(kinds).toBe(DEFAULT_KINDS);
    const tag = (n: number) => `tag-${n}`;
    lib.index.transaction(() => {
      for (let i = 0; i < 6000; i++) {
        const tags = [tag(i % 700), tag((i * 7) % 900), tag((i * 13) % 5)];
        lib.index.upsert(buildRecord(`notes/n${i}.md`, `---\nid: n${i}\ntype: note\ntitle: Note ${i}\ncreated: 2026-01-01T00:00:00Z\ntags: [${tags.join(', ')}]\n---\nx\n`));
      }
    });
    const start = performance.now();
    const found = lookForFinds(lib, new Date('2026-12-31T20:00:00Z'), LA);
    expect(found.length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
