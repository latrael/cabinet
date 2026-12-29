import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cleanFolderPath, compareNames, extractLinks, folderOfPath, Library, rewriteFolderLinks, rewriteLinks } from '../src/index.ts';
import { tempDir, waitFor } from './helpers.ts';

let dir: string;
let cleanup: () => void;
let lib: Library;

beforeEach(async () => {
  ({ dir, cleanup } = tempDir());
  lib = await Library.open(dir, { git: true, debounceMs: 20 });
});
afterEach(async () => {
  await lib.close();
  cleanup();
});

const raw = (path: string) => readFileSync(join(dir, path), 'utf8');

describe('folder names', () => {
  test('nothing escapes notes/ and nothing lands in a folder the index skips', () => {
    expect(cleanFolderPath('Econ 101/Week 1')).toBe('Econ 101/Week 1');
    expect(cleanFolderPath(' /Econ//Week: 1?/ ')).toBe('Econ/Week 1');
    expect(cleanFolderPath('')).toBe('');
    expect(() => cleanFolderPath('../../etc')).toThrow();
    expect(cleanFolderPath('.obsidian')).toBe('obsidian');
    expect(() => cleanFolderPath('Econ/attachments')).toThrow(/reserved/);
    expect(['Week 10', 'week 2', 'Week 1'].sort(compareNames)).toEqual(['Week 1', 'week 2', 'Week 10']);
  });
});

describe('notes in folders', () => {
  test('a note is a file in a real folder, and is found by slug wherever it is', () => {
    const a = lib.create({ type: 'note', title: 'Supply and demand', folder: 'Econ 101/Week 1' });
    expect(a.path).toBe('notes/Econ 101/Week 1/supply-and-demand.md');
    // The same folder in another case is the same folder.
    const b = lib.create({ type: 'note', title: 'Elasticity', folder: 'econ 101/week 1', body: 'See [[supply-and-demand]].' });
    expect(folderOfPath(b.path)).toBe('Econ 101/Week 1');
    expect(lib.index.backlinks(a.id).map((x) => x.sourceId)).toEqual([b.id]);
    expect(lib.notesTree().folders).toEqual(['Econ 101', 'Econ 101/Week 1']);
    // Two notes with one title never share a slug, even in different folders.
    expect(lib.create({ type: 'note', title: 'Elasticity', folder: 'Other' }).slug).toBe('elasticity-2');
  });

  test('moving a note keeps its id, its links and its card on a canvas', async () => {
    const a = lib.create({ type: 'note', title: 'Inflation' });
    const b = lib.create({ type: 'note', title: 'CPI', body: '[[inflation]] and ![[inflation]]' });
    const canvas = lib.canvases.create('Macro', 'you', { nodes: [{ id: 'n1', type: 'file', file: a.path, x: 0, y: 0, width: 200, height: 100 }], edges: [] });
    const moved = lib.moveNote(a.id, 'Macro/Prices');
    expect(moved.path).toBe('notes/Macro/Prices/inflation.md');
    expect(moved.id).toBe(a.id);
    expect(existsSync(join(dir, a.path))).toBe(false);
    expect(lib.index.backlinks(a.id).map((x) => x.sourceId)).toEqual([b.id, b.id]);
    expect(raw(`canvases/${canvas.slug}.canvas`)).toContain('notes/Macro/Prices/inflation.md');
    expect(lib.moveNote(a.id, '').path).toBe('notes/inflation.md');
    await lib.git!.flush();
    expect(await lib.git!.log(20, 'notes/inflation.md')).not.toHaveLength(0);
  });

  test('a file from another editor without an id keeps one identity when it moves', () => {
    mkdirSync(join(dir, 'notes/Old'), { recursive: true });
    writeFileSync(join(dir, 'notes/Old/plain.md'), '# Plain\n\nJust text.\n');
    lib.sync();
    const id = lib.resolveLink('plain')!;
    expect(lib.moveNote(id, 'New').id).toBe(id);
    lib.renameFolder('New', 'Newer');
    expect(lib.read(id).path).toBe('notes/Newer/plain.md');
    expect(lib.read(id).body).toContain('Just text.');
  });

  test('renaming a note rewrites embeds of it too, but not embedded files', () => {
    const a = lib.create({ type: 'note', title: 'Draft' });
    const b = lib.create({ type: 'note', title: 'Reader', body: '![[draft#Intro]] [[draft|the draft]] ![[attachments/2026/12/draft.png]]' });
    lib.update(a.id, { frontmatter: { title: 'Final' } });
    expect(lib.read(b.id).body.trim()).toBe('![[final#Intro]] [[final|the draft]] ![[attachments/2026/12/draft.png]]');
  });
});

describe('folders', () => {
  test('an empty folder is listed, committed and refuses a twin', async () => {
    lib.createFolder('Econ');
    expect(lib.noteFolders()).toEqual(['Econ']);
    expect(() => lib.createFolder('econ')).toThrow(/already/);
    await lib.git!.flush();
    expect(await lib.git!.log(5, 'notes/Econ/.gitkeep')).toHaveLength(1);
  });

  test('renaming a folder moves everything in it and rewrites links to it and its subfolders', async () => {
    const a = lib.create({ type: 'note', title: 'GDP', folder: 'Econ/Week 1' });
    const b = lib.create({ type: 'note', title: 'Index', body: 'All of [[Econ/]], start at [[Econ/Week 1/|week one]]. Not [[Economy/]].' });
    lib.create({ type: 'note', title: 'Other', folder: 'Economy' });
    expect(lib.renameFolder('Econ', 'Year 1/Economics')).toBe('Year 1/Economics');
    expect(lib.read(a.id).path).toBe('notes/Year 1/Economics/Week 1/gdp.md');
    expect(lib.read(b.id).body.trim()).toBe('All of [[Year 1/Economics/]], start at [[Year 1/Economics/Week 1/|week one]]. Not [[Economy/]].');
    expect(lib.noteFolders()).toEqual(['Economy', 'Year 1', 'Year 1/Economics', 'Year 1/Economics/Week 1']);
    expect(() => lib.renameFolder('Year 1', 'Year 1/Economics/Loop')).toThrow(/into itself/);
    expect(() => lib.renameFolder('Economy', 'year 1')).toThrow(/already/);
    expect(lib.renameFolder('Economy', 'economy')).toBe('economy');
    await lib.git!.flush();
    expect((await lib.git!.log(3))[0].author).toBe('you');
    // Only the case changes: later edits are still committed (one file, two spellings, on a Mac).
    const other = lib.resolveLink('other')!;
    lib.renameFolder('economy', 'Economy');
    lib.update(other, { body: 'Edited after the rename.' });
    await lib.git!.flush();
    const { execFileSync } = await import('node:child_process');
    expect(execFileSync('git', ['show', 'HEAD:notes/Economy/other.md'], { cwd: dir, encoding: 'utf8' })).toContain('Edited after the rename.');
    expect(execFileSync('git', ['status', '--porcelain', 'notes'], { cwd: dir, encoding: 'utf8' })).toBe('');
  });

  test('deleting a folder removes only that folder, after committing what was in it', async () => {
    const a = lib.create({ type: 'note', title: 'Gone', folder: 'Trash me/Deep', body: 'Bring me back.' });
    const kept = lib.create({ type: 'note', title: 'Kept', folder: 'Trash me too' });
    writeFileSync(join(dir, 'notes/Trash me/figure.csv'), 'a,b\n');
    expect(await lib.deleteFolder('Trash me')).toEqual({ deleted: 1 });
    expect(lib.index.getSummary(a.id)).toBeUndefined();
    expect(lib.read(kept.id).title).toBe('Kept');
    expect(lib.noteFolders()).toEqual(['Trash me too']);
    await lib.git!.flush();
    const { execFileSync } = await import('node:child_process');
    const log = execFileSync('git', ['log', '--diff-filter=D', '--name-only', '--format=%H'], { cwd: dir, encoding: 'utf8' }).trim().split('\n');
    expect(log).toContain('notes/Trash me/figure.csv');
    expect(execFileSync('git', ['show', `${log[0]}^:notes/Trash me/Deep/gone.md`], { cwd: dir, encoding: 'utf8' })).toContain('Bring me back.');
    await expect(lib.deleteFolder('')).rejects.toThrow();
    await expect(lib.deleteFolder('Nope')).rejects.toThrow();
  });

  test('without git a deleted folder goes to the trash', async () => {
    const t = tempDir();
    const plain = await Library.open(t.dir, { git: false });
    plain.create({ type: 'note', title: 'Note', folder: 'Bin' });
    await plain.deleteFolder('Bin');
    const { readdirSync } = await import('node:fs');
    const [name] = readdirSync(join(t.dir, '.cabinet/trash'));
    expect(existsSync(join(t.dir, '.cabinet/trash', name, 'note.md'))).toBe(true);
    await plain.close();
    t.cleanup();
  });
});

test('moves made in the app do not come back from the watcher as new or deleted notes', async () => {
  const t = tempDir();
  const w = await Library.open(t.dir, { git: false, watch: true });
  const a = w.create({ type: 'note', title: 'Watched', folder: 'A' });
  await new Promise((r) => setTimeout(r, 400));
  const events: any[] = [];
  w.on('event', (e) => events.push(e));
  w.renameFolder('A', 'B');
  writeFileSync(join(t.dir, 'notes/B/outside.md'), 'From another editor\n');
  await waitFor(() => events.find((e) => e.origin === 'disk' && e.path === 'notes/B/outside.md'));
  await new Promise((r) => setTimeout(r, 300));
  expect(events.filter((e) => e.origin === 'disk' && e.id === a.id)).toEqual([]);
  expect(w.read(a.id).path).toBe('notes/B/watched.md');
  await w.close();
  t.cleanup();
});

test('link rewriting leaves code and other folders alone', () => {
  expect(rewriteFolderLinks('`[[A/]]` [[A/]] [[AB/]] [[a/b/]]', 'A', 'Z').text).toBe('`[[A/]]` [[Z/]] [[AB/]] [[Z/b/]]');
  expect(rewriteLinks('[[a/]] [[a]]', ['a'], 'b').text).toBe('[[a/]] [[b]]');
  expect(extractLinks('[[Econ/Week 1/|w]]')[0]).toMatchObject({ target: 'Econ/Week 1/', alias: 'w' });
});
