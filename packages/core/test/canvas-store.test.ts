import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simpleGit } from 'simple-git';
import { afterEach, describe, expect, test } from 'vitest';
import { exportLibrary, restoreLibrary } from '../src/archive.ts';
import { CanvasValidationError, serializeCanvas, type CanvasDocument } from '../src/canvas.ts';
import { CanvasConflictError, CanvasNotFoundError } from '../src/canvas-store.ts';
import { Library } from '../src/library.ts';
import { FOREIGN_CANVAS, sleep, tempDir, tempSample, waitFor } from './helpers.ts';

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

async function openSample(opts: Parameters<typeof Library.open>[1] = { git: false }) {
  const t = tempSample({ canvases: false });
  const lib = await Library.open(t.dir, opts);
  cleanups.push(t.cleanup, () => lib.close());
  return lib;
}

const card = (id: string, file: string, x = 0): CanvasDocument['nodes'][number] => ({ id, type: 'file', file, x, y: 0, width: 262, height: 140 });

describe('canvas folder', () => {
  test('a new library gets an empty canvases/ folder; an existing one gets it on open', async () => {
    const t = tempDir();
    cleanups.push(t.cleanup);
    Library.initStructure(join(t.dir, 'fresh'));
    expect(readdirSync(join(t.dir, 'fresh', 'canvases'))).toEqual([]);

    const s = tempSample({ canvases: false });
    cleanups.push(s.cleanup);
    expect(existsSync(join(s.dir, 'canvases'))).toBe(false);
    const lib = await Library.open(s.dir, { git: false });
    cleanups.push(() => lib.close());
    expect(readdirSync(join(s.dir, 'canvases'))).toEqual([]);
  });

  test('the first list seeds "Main" once; deleting it does not bring it back', async () => {
    const lib = await openSample();
    const first = lib.canvases.list();
    expect(first.map((c) => [c.slug, c.name, c.nodeCount])).toEqual([['main', 'Main', 0]]);
    expect(lib.canvases.list()).toHaveLength(1);
    lib.canvases.delete('main');
    expect(lib.canvases.list()).toEqual([]);
  });

  test('the sample library ships a "Main" canvas whose cards all point at real items', async () => {
    const t = tempSample();
    cleanups.push(t.cleanup);
    const text = readFileSync(join(t.dir, 'canvases', 'main.canvas'), 'utf8');
    expect(serializeCanvas(JSON.parse(text))).toBe(text); // already canonical
    const lib = await Library.open(t.dir, { git: false });
    cleanups.push(() => lib.close());
    expect(lib.canvases.list().map((c) => [c.slug, c.name, c.nodeCount, c.edgeCount])).toEqual([['main', 'Main', 7, 4]]);
    const doc = lib.canvases.get('main').doc;
    for (const n of doc.nodes) if (n.type === 'file') expect(existsSync(join(t.dir, n.file as string))).toBe(true);
    expect(doc.edges.every((e) => e.label)).toBe(true);
  });

  test('canvases are not indexed as items', async () => {
    const lib = await openSample();
    const before = lib.index.counts().total;
    lib.canvases.create('Listening room');
    lib.sync();
    expect(lib.index.counts().total).toBe(before);
  });
});

describe('canvas store', () => {
  test('a card knows the kind its item says it is', async () => {
    const lib = await openSample();
    const idea = lib.create({ type: 'note', title: 'Booth of felt', frontmatter: { kind: 'idea' } as never });
    const made = lib.canvases.create('Booths');
    const { canvas } = lib.canvases.save(made.slug, { nodes: [card('n1', idea.path), card('n2', 'sources/japanese-listening-rooms.md', 300)], edges: [] });
    expect(canvas.items[idea.path]).toMatchObject({ missing: false, kind: 'idea' });
    expect(canvas.items['sources/japanese-listening-rooms.md']).toMatchObject({ missing: false });
    expect(canvas.items['sources/japanese-listening-rooms.md']?.kind).toBeUndefined();
  });

  test('create, get, save with conflict detection, duplicate, rename, delete', async () => {
    const lib = await openSample();
    const created = lib.canvases.create('Listening Room');
    expect(created).toMatchObject({ slug: 'listening-room', name: 'Listening Room', path: 'canvases/listening-room.canvas', doc: { nodes: [], edges: [] }, items: {} });
    // a taken slug gets a suffix
    expect(lib.canvases.create('listening room').slug).toBe('listening-room-2');

    const doc: CanvasDocument = {
      nodes: [card('n1', 'sources/japanese-listening-rooms.md'), card('n2', 'notes/deleted-long-ago.md', 300), { id: 'n3', type: 'text', text: 'Quiet?', x: 0, y: 200, width: 200, height: 60, cabinetStyle: 'plain' }],
      edges: [
        { id: 'e1', fromNode: 'n1', toNode: 'n3', toEnd: 'arrow', label: 'Supports' },
        { id: 'e2', fromNode: 'n1', toNode: 'gone' },
      ],
    };
    const saved = lib.canvases.save('listening-room', doc, { baseHash: created.hash });
    expect(saved.droppedEdges).toEqual(['e2']);
    expect(saved.canvas.doc.edges.map((e) => e.id)).toEqual(['e1']);
    expect(saved.canvas.hash).not.toBe(created.hash);
    // name is owned by the server and survives a save without it
    expect(saved.canvas.doc.cabinetName).toBe('Listening Room');
    expect(saved.canvas.items['sources/japanese-listening-rooms.md']).toMatchObject({ missing: false, title: 'Japanese listening rooms', type: 'article' });
    expect(saved.canvas.items['notes/deleted-long-ago.md']).toEqual({ path: 'notes/deleted-long-ago.md', missing: true, exists: false });

    // stale base hash: refused, with the current version attached
    try {
      lib.canvases.save('listening-room', { nodes: [], edges: [] }, { baseHash: created.hash });
      throw new Error('expected a conflict');
    } catch (e) {
      expect(e).toBeInstanceOf(CanvasConflictError);
      expect((e as CanvasConflictError).current.hash).toBe(saved.canvas.hash);
      expect((e as CanvasConflictError).current.doc.nodes).toHaveLength(3);
    }

    const copy = lib.canvases.duplicate('listening-room');
    expect(copy).toMatchObject({ slug: 'listening-room-copy', name: 'Listening Room copy' });
    expect(copy.doc.nodes).toEqual(saved.canvas.doc.nodes);

    const renamed = lib.canvases.rename('listening-room', 'Quiet rooms');
    expect(renamed).toMatchObject({ slug: 'quiet-rooms', name: 'Quiet rooms' });
    expect(renamed.doc.nodes).toEqual(saved.canvas.doc.nodes);
    expect(existsSync(join(lib.root, 'canvases/listening-room.canvas'))).toBe(false);
    expect(() => lib.canvases.get('listening-room')).toThrow(CanvasNotFoundError);
    // renaming to a name with the same slug only changes the display name
    expect(lib.canvases.rename('quiet-rooms', 'Quiet Rooms')).toMatchObject({ slug: 'quiet-rooms', name: 'Quiet Rooms' });

    lib.canvases.delete('quiet-rooms');
    expect(existsSync(join(lib.root, 'canvases/quiet-rooms.canvas'))).toBe(false);
    expect(lib.canvases.list().map((c) => c.slug)).toEqual(['listening-room-2', 'listening-room-copy']);
  });

  test('a foreign file keeps its extra properties when Cabinet saves it', async () => {
    const lib = await openSample();
    mkdirSync(join(lib.root, 'canvases'), { recursive: true });
    writeFileSync(join(lib.root, 'canvases/from-obsidian.canvas'), FOREIGN_CANVAS);
    const c = lib.canvases.get('from-obsidian');
    expect(c.name).toBe('From obsidian');
    const { canvas } = lib.canvases.save('from-obsidian', c.doc, { baseHash: c.hash });
    const onDisk = readFileSync(join(lib.root, 'canvases/from-obsidian.canvas'), 'utf8');
    expect(JSON.parse(onDisk)).toEqual(JSON.parse(FOREIGN_CANVAS));
    expect(onDisk).toBe(serializeCanvas(canvas.doc));
    expect(canvas.items['sources/japanese-listening-rooms.md']?.missing).toBe(false);
  });

  test('invalid documents and unsafe slugs are rejected and never written', async () => {
    const lib = await openSample();
    const c = lib.canvases.create('Safe');
    const before = readFileSync(join(lib.root, c.path), 'utf8');
    expect(() => lib.canvases.save('safe', { nodes: [card('a', '../../etc/passwd')], edges: [] })).toThrow(CanvasValidationError);
    expect(() => lib.canvases.save('safe', { nodes: 'nope' } as never)).toThrow(CanvasValidationError);
    expect(() => lib.canvases.save('safe', { nodes: [{ id: 'a', type: 'text', text: 'x'.repeat(2 * 1024 * 1024), x: 0, y: 0, width: 1, height: 1 }], edges: [] })).toThrow(/limit is 2.0 MB/);
    expect(readFileSync(join(lib.root, c.path), 'utf8')).toBe(before);
    for (const slug of ['../notes/vinyl-care', '..', '.git']) expect(() => lib.canvases.get(slug)).toThrow(CanvasValidationError);
    expect(() => lib.canvases.save('../escape', { nodes: [], edges: [] })).toThrow(CanvasValidationError);
    expect(existsSync(join(lib.root, 'escape.canvas'))).toBe(false);
  });

  test('renaming an item rewrites file paths and text-card links in every canvas; deleting an item leaves the node', async () => {
    const lib = await openSample();
    const rooms = lib.find('japanese-listening-rooms')!;
    const a = lib.canvases.create('A', 'you', { nodes: [card('n1', rooms.path), card('n2', 'notes/vinyl-care.md')], edges: [] });
    const b = lib.canvases.create('B', 'you', { nodes: [card('n1', rooms.path, 50)], edges: [], extra: { keep: true } });
    const untouched = lib.canvases.create('C', 'you', { nodes: [card('n1', 'notes/vinyl-care.md')], edges: [] });
    const text = (id: string, t: string) => ({ id, type: 'text' as const, text: t, x: 0, y: 300, width: 250, height: 80 });
    const linked = lib.canvases.create('D', 'you', { nodes: [text('t1', 'See [[japanese-listening-rooms#Light|the rooms]] and [[Japanese listening rooms]], not [[vinyl-care]]')], edges: [] });
    const cBefore = readFileSync(join(lib.root, untouched.path), 'utf8');
    const events: any[] = [];
    lib.on('event', (e) => events.push(e));

    const renamed = lib.rename(rooms.id, 'Listening rooms of Japan');
    expect(renamed.path).toBe('sources/listening-rooms-of-japan.md');
    expect(lib.canvases.get(a.slug).doc.nodes.map((n) => (n.type === 'file' ? n.file : ''))).toEqual(['sources/listening-rooms-of-japan.md', 'notes/vinyl-care.md']);
    const bAfter = lib.canvases.get(b.slug);
    expect(bAfter.doc.nodes[0]).toMatchObject({ file: 'sources/listening-rooms-of-japan.md', x: 50 });
    expect(bAfter.doc.extra).toEqual({ keep: true });
    expect(bAfter.items['sources/listening-rooms-of-japan.md']).toMatchObject({ missing: false, id: rooms.id });
    expect(readFileSync(join(lib.root, untouched.path), 'utf8')).toBe(cBefore);
    // [[links]] in text cards follow the new slug, by old slug or old title, keeping headings and aliases.
    expect((lib.canvases.get(linked.slug).doc.nodes[0] as { text: string }).text).toBe('See [[listening-rooms-of-japan#Light|the rooms]] and [[listening-rooms-of-japan]], not [[vinyl-care]]');
    expect(events.filter((e) => e.kind === 'canvas').map((e) => e.data)).toEqual([
      { change: 'updated', slug: 'a' },
      { change: 'updated', slug: 'b' },
      { change: 'updated', slug: 'd' },
    ]);

    lib.delete(lib.find('vinyl-care')!.id);
    const aAfter = lib.canvases.get(a.slug);
    expect(aAfter.doc.nodes).toHaveLength(2);
    expect(aAfter.items['notes/vinyl-care.md']).toEqual({ path: 'notes/vinyl-care.md', missing: true, exists: false });
  });

  test('writes are committed with the right author and note', async () => {
    const lib = await openSample({ git: true, debounceMs: 20 });
    const c = lib.canvases.create('Main', 'agent:claude');
    await lib.git!.flush();
    lib.canvases.save('main', { nodes: [card('n1', 'notes/vinyl-care.md')], edges: [] }, { baseHash: c.hash }, 'you');
    await lib.git!.flush();
    lib.canvases.rename('main', 'Studio', 'telegram');
    await lib.git!.flush();
    lib.canvases.duplicate('studio', 'you');
    await lib.git!.flush();
    lib.canvases.delete('studio-copy', 'agent:claude');
    await lib.git!.flush();
    const log = await simpleGit(lib.root).log();
    const recent = log.all.slice(0, 5).map((x) => [x.author_name, x.message]);
    expect(recent).toEqual([
      ['agent:claude', 'agent:claude: delete canvas “Studio copy”'],
      ['you', 'you: add canvas “Studio copy”'],
      ['telegram', 'telegram: rename canvas “Main” → “Studio”'],
      ['you', 'you: edit canvas “Main”'],
      ['agent:claude', 'agent:claude: add canvas “Main”'],
    ]);
    // the rename commit records the move, so history is recoverable
    const show = await simpleGit(lib.root).raw(['show', '--stat', '--format=', log.all[2].hash]);
    expect(show).toContain('canvases/');
  });

  test('export, restore and rebuild keep canvases intact', async () => {
    const lib = await openSample();
    lib.canvases.create('Kept', 'you', { nodes: [card('n1', 'notes/vinyl-care.md')], edges: [], metadata: { a: 1 } });
    const text = readFileSync(join(lib.root, 'canvases/kept.canvas'), 'utf8');
    lib.rebuild();
    expect(readFileSync(join(lib.root, 'canvases/kept.canvas'), 'utf8')).toBe(text);

    const zip = exportLibrary(lib.root);
    await lib.close();
    rmSync(join(lib.root, 'canvases'), { recursive: true });
    const { backup } = restoreLibrary(lib.root, zip);
    if (backup) cleanups.push(() => rmSync(backup, { recursive: true, force: true }));
    expect(readFileSync(join(lib.root, 'canvases/kept.canvas'), 'utf8')).toBe(text);
    const reopened = await Library.open(lib.root, { git: false });
    cleanups.push(() => reopened.close());
    reopened.rebuild();
    expect(reopened.canvases.list().map((c) => c.slug)).toEqual(['kept']);
  });
});

describe('canvas watcher', () => {
  test('external edits, creates and deletes of .canvas files are announced; our own writes are not', async () => {
    const lib = await openSample({ git: false, watch: true });
    const events: any[] = [];
    lib.on('event', (e) => e.kind === 'canvas' && events.push(e));
    const c = lib.canvases.create('Watched');
    await sleep(400);
    expect(events.filter((e) => e.origin === 'disk')).toHaveLength(0);

    const p = join(lib.root, c.path);
    const doc = JSON.parse(readFileSync(p, 'utf8'));
    doc.nodes.push({ id: 'x', type: 'text', text: 'from another editor', x: 0, y: 0, width: 10, height: 10 });
    writeFileSync(p, JSON.stringify(doc, null, '\t'));
    const updated = await waitFor(() => events.find((e) => e.origin === 'disk' && e.data.change === 'updated'));
    expect(updated).toMatchObject({ kind: 'canvas', path: 'canvases/watched.canvas', data: { slug: 'watched' } });
    expect(lib.canvases.get('watched').doc.nodes).toHaveLength(1);

    writeFileSync(join(lib.root, 'canvases/new-one.canvas'), '{"nodes":[],"edges":[]}');
    await waitFor(() => events.find((e) => e.origin === 'disk' && e.data.change === 'created' && e.data.slug === 'new-one'));

    rmSync(p);
    await waitFor(() => events.find((e) => e.origin === 'disk' && e.data.change === 'deleted' && e.data.slug === 'watched'));

    // the app's own save, rename and delete produce app events only
    const before = events.length;
    const n = lib.canvases.get('new-one');
    lib.canvases.save('new-one', { nodes: [card('a', 'notes/vinyl-care.md')], edges: [] }, { baseHash: n.hash });
    lib.canvases.rename('new-one', 'Renamed');
    lib.canvases.delete('renamed');
    await sleep(600);
    expect(events.slice(before).map((e) => `${e.origin}:${e.data.change}`)).toEqual(['app:updated', 'app:renamed', 'app:deleted']);
  });
});

describe('item → canvases index', () => {
  const on = (lib: Library, path: string) => lib.canvases.forItem(path).map((c) => `${c.slug}:${c.name}:${c.nodeIds.join(',')}`);

  test('is built on open from the canvas files', async () => {
    const t = tempSample();
    cleanups.push(t.cleanup);
    writeFileSync(join(t.dir, 'canvases', 'broken.canvas'), '{ not json');
    writeFileSync(
      join(t.dir, 'canvases', 'Board from Obsidian.canvas'),
      serializeCanvas({ nodes: [card('o1', 'notes/what-makes-a-room-calm.md'), card('o2', 'notes/what-makes-a-room-calm.md', 300)], edges: [] }),
    );
    const lib = await Library.open(t.dir, { git: false });
    cleanups.push(() => lib.close());
    const mainId = lib.canvases.get('main').doc.nodes.find((n) => n.type === 'file' && n.file === 'notes/what-makes-a-room-calm.md')!.id;
    // sorted by name, every node for the path, the broken file left out
    expect(on(lib, 'notes/what-makes-a-room-calm.md')).toEqual(['Board from Obsidian:Board from Obsidian:o1,o2', `main:Main:${mainId}`]);
    expect(lib.canvases.forItem('notes/vinyl-care.md')).toEqual([]);
    expect(lib.canvases.forItem('notes/what-makes-a-room-calm.md')[1]).toEqual({ slug: 'main', name: 'Main', path: 'canvases/main.canvas', nodeIds: [mainId] });
  });

  test('follows creates, saves, canvas renames, duplicates and deletes', async () => {
    const lib = await openSample();
    const a = lib.canvases.create('Listening room', 'you', { nodes: [card('n1', 'notes/vinyl-care.md')], edges: [] });
    expect(on(lib, 'notes/vinyl-care.md')).toEqual(['listening-room:Listening room:n1']);

    const saved = lib.canvases.save(a.slug, { nodes: [card('n2', 'sources/japanese-listening-rooms.md')], edges: [] }, { baseHash: a.hash }).canvas;
    expect(on(lib, 'notes/vinyl-care.md')).toEqual([]);
    expect(on(lib, 'sources/japanese-listening-rooms.md')).toEqual(['listening-room:Listening room:n2']);

    lib.canvases.rename(saved.slug, 'Quiet rooms');
    expect(on(lib, 'sources/japanese-listening-rooms.md')).toEqual(['quiet-rooms:Quiet rooms:n2']);
    lib.canvases.rename('quiet-rooms', 'Quiet Rooms'); // same slug, new name
    expect(on(lib, 'sources/japanese-listening-rooms.md')).toEqual(['quiet-rooms:Quiet Rooms:n2']);

    lib.canvases.duplicate('quiet-rooms');
    expect(on(lib, 'sources/japanese-listening-rooms.md')).toEqual(['quiet-rooms:Quiet Rooms:n2', 'quiet-rooms-copy:Quiet Rooms copy:n2']);

    lib.canvases.delete('quiet-rooms');
    lib.canvases.delete('quiet-rooms-copy');
    expect(on(lib, 'sources/japanese-listening-rooms.md')).toEqual([]);
  });

  test('follows item renames; an item delete leaves its card, so the path stays indexed', async () => {
    const lib = await openSample();
    const rooms = lib.find('japanese-listening-rooms')!;
    lib.canvases.create('A', 'you', { nodes: [card('n1', rooms.path)], edges: [] });
    const renamed = lib.rename(rooms.id, 'Listening rooms of Japan');
    expect(on(lib, rooms.path)).toEqual([]);
    expect(on(lib, renamed.path)).toEqual(['a:A:n1']);

    // The card stays on the canvas (shown as missing); an item saved again at that path is on it again.
    lib.delete(renamed.id);
    expect(on(lib, renamed.path)).toEqual(['a:A:n1']);
  });

  test('follows edits, creates and deletes made outside the app, through the watcher', async () => {
    const lib = await openSample({ git: false, watch: true });
    const c = lib.canvases.create('Watched', 'you', { nodes: [card('n1', 'notes/vinyl-care.md')], edges: [] });
    const p = join(lib.root, c.path);
    const doc = JSON.parse(readFileSync(p, 'utf8'));
    doc.nodes.push(card('x', 'notes/what-makes-a-room-calm.md'));
    writeFileSync(p, JSON.stringify(doc, null, '\t'));
    await waitFor(() => lib.canvases.forItem('notes/what-makes-a-room-calm.md').length);
    expect(on(lib, 'notes/what-makes-a-room-calm.md')).toEqual(['watched:Watched:x']);

    writeFileSync(join(lib.root, 'canvases/elsewhere.canvas'), JSON.stringify({ nodes: [card('e1', 'notes/vinyl-care.md')], edges: [] }));
    await waitFor(() => lib.canvases.forItem('notes/vinyl-care.md').length === 2);

    writeFileSync(join(lib.root, 'canvases/elsewhere.canvas'), '{ broken');
    await waitFor(() => lib.canvases.forItem('notes/vinyl-care.md').length === 1);

    rmSync(p);
    await waitFor(() => !lib.canvases.forItem('notes/vinyl-care.md').length);
    expect(lib.canvases.forItem('notes/what-makes-a-room-calm.md')).toEqual([]);
  });
});

describe('linking notes from arrows (#48)', () => {
  const VINYL = 'notes/vinyl-care.md';
  const WARM = 'notes/what-makes-a-room-calm.md';
  const SHARED_SLUG = 'notes/warm-light.md'; // a collection is also called warm-light
  const SOURDOUGH = 'notes/sourdough-log.md';
  const LAMP = 'sources/akari-style-floor-lamp.md';
  const PROJECT = 'projects/reading-corner.md';
  const section = (lib: Library, path: string) => {
    const id = lib.index.idForPath(path)!;
    const body = lib.read(id).body;
    const m = /## Canvas links\n([\s\S]*?)(?:\n## |\s*$)/.exec(body);
    return m ? m[1].trim() : undefined;
  };
  const slugOf = (lib: Library, path: string) => lib.read(lib.index.idForPath(path)!).slug;
  const doc = (edges: CanvasDocument['edges']): CanvasDocument => ({
    nodes: [card('a', VINYL), card('b', WARM, 300), card('c', LAMP, 600), card('d', PROJECT, 900), card('e', SOURDOUGH, 1200), { id: 't', type: 'text', text: 'hi', x: 0, y: 300, width: 200, height: 60 }],
    edges,
  });

  test('nothing is written until the canvas links notes; then arrows become [[links]] and leave again', async () => {
    const lib = await openSample();
    const vinylBefore = lib.rawText(lib.index.idForPath(VINYL)!);
    lib.canvases.create('Ideas', 'you', doc([{ id: 'e1', fromNode: 'a', toNode: 'b', label: 'pairs\nwith' }]));
    expect(lib.rawText(lib.index.idForPath(VINYL)!)).toBe(vinylBefore);

    const on = lib.canvases.setLinkNotes('ideas', true);
    expect(on.doc.cabinetLinkNotes).toBe(true);
    expect(section(lib, VINYL)).toBe(`- [[${slugOf(lib, WARM)}]]: pairs with`);
    expect(section(lib, WARM)).toBeUndefined(); // only the note the arrow starts from
    const vinyl = lib.index.idForPath(VINYL)!;
    expect(lib.index.backlinks(lib.index.idForPath(WARM)!).some((b) => b.sourceId === vinyl)).toBe(true);

    // A save from the page cannot drop the setting: the server owns it.
    const saved = lib.canvases.save('ideas', { ...doc([{ id: 'e1', fromNode: 'a', toNode: 'b' }, { id: 'e2', fromNode: 'a', toNode: 'e' }]) });
    expect(saved.canvas.doc.cabinetLinkNotes).toBe(true);
    expect(section(lib, VINYL)).toBe(`- [[${slugOf(lib, WARM)}]]\n- [[${slugOf(lib, SOURDOUGH)}]]`);

    // Removing an arrow removes its link and leaves the rest of the note alone.
    lib.canvases.save('ideas', doc([{ id: 'e2', fromNode: 'a', toNode: 'e' }]));
    expect(section(lib, VINYL)).toBe(`- [[${slugOf(lib, SOURDOUGH)}]]`);

    lib.canvases.setLinkNotes('ideas', false);
    expect(section(lib, VINYL)).toBeUndefined();
    expect(parseBody(lib.rawText(vinyl))).toBe(parseBody(vinylBefore));
  });

  test('sources are never edited: the link goes into the note at the other end', async () => {
    const lib = await openSample();
    lib.canvases.create('Lamps', 'you', { ...doc([{ id: 'e1', fromNode: 'c', toNode: 'b', label: 'inspired' }, { id: 'e2', fromNode: 'c', toNode: 'd' }]), cabinetLinkNotes: true });
    const lampBefore = readFileSync(join(lib.root, LAMP), 'utf8');
    expect(section(lib, WARM)).toBe(`- [[${slugOf(lib, LAMP)}]]: inspired`);
    expect(section(lib, PROJECT)).toBe(`- [[${slugOf(lib, LAMP)}]]`);
    expect(readFileSync(join(lib.root, LAMP), 'utf8')).toBe(lampBefore);
  });

  test('two-headed arrows link both ways; the same link from two canvases is written once', async () => {
    const lib = await openSample();
    lib.canvases.create('One', 'you', { ...doc([{ id: 'e1', fromNode: 'a', toNode: 'b', fromEnd: 'arrow' }]), cabinetLinkNotes: true });
    lib.canvases.create('Two', 'you', { ...doc([{ id: 'e1', fromNode: 'a', toNode: 'b' }]), cabinetLinkNotes: true });
    expect(section(lib, VINYL)).toBe(`- [[${slugOf(lib, WARM)}]]`);
    expect(section(lib, WARM)).toBe(`- [[${slugOf(lib, VINYL)}]]`);
    lib.canvases.delete('one');
    expect(section(lib, VINYL)).toBe(`- [[${slugOf(lib, WARM)}]]`);
    expect(section(lib, WARM)).toBeUndefined();
  });

  test('a slug two items share is linked by id, so the link reaches the right one', async () => {
    const lib = await openSample();
    lib.canvases.create('Light', 'you', { nodes: [card('a', VINYL), card('b', SHARED_SLUG, 300)], edges: [{ id: 'e1', fromNode: 'a', toNode: 'b' }], cabinetLinkNotes: true });
    const target = lib.index.idForPath(SHARED_SLUG)!;
    expect(section(lib, VINYL)).toBe(`- [[${target}|Warm light]]`);
    expect(lib.index.backlinks(target).some((b) => b.sourceId === lib.index.idForPath(VINYL))).toBe(true);
  });

  test('renaming or deleting an item keeps the links right', async () => {
    const lib = await openSample();
    lib.canvases.create('Ideas', 'you', { ...doc([{ id: 'e1', fromNode: 'a', toNode: 'b' }, { id: 'e2', fromNode: 'a', toNode: 'e' }]), cabinetLinkNotes: true });
    const warm = lib.index.idForPath(WARM)!;
    const renamed = lib.rename(warm, 'Warm light at night');
    expect(section(lib, VINYL)).toBe(`- [[${renamed.slug}]]\n- [[${slugOf(lib, SOURDOUGH)}]]`);
    lib.delete(lib.index.idForPath(SOURDOUGH)!);
    expect(section(lib, VINYL)).toBe(`- [[${renamed.slug}]]`);
  });

  test('a canvas edited outside Cabinet updates the notes; hand edits to the section are replaced', async () => {
    const lib = await openSample({ git: false, watch: true });
    const file = join(lib.root, 'canvases', 'outside.canvas');
    writeFileSync(file, serializeCanvas({ ...doc([{ id: 'e1', fromNode: 'a', toNode: 'b' }]), cabinetLinkNotes: true }));
    await waitFor(() => section(lib, VINYL) === `- [[${slugOf(lib, WARM)}]]`);
    const vinyl = lib.index.idForPath(VINYL)!;
    lib.update(vinyl, { body: lib.read(vinyl).body.replace(/## Canvas links\n[^\n]*/, '## Canvas links\n- my own line') });
    writeFileSync(file, serializeCanvas({ ...doc([{ id: 'e1', fromNode: 'a', toNode: 'e' }]), cabinetLinkNotes: true }));
    await waitFor(() => section(lib, VINYL) === `- [[${slugOf(lib, SOURDOUGH)}]]`);
  });
});

function parseBody(text: string): string {
  return text.replace(/^---[\s\S]*?\n---\n/, '').trim();
}
