// #45: list_canvases, get_canvas, add_to_canvas, remove_from_canvas, delete_canvas and delete_item over a real MCP client.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { simpleGit } from 'simple-git';
import { Library, agentsMd, type CanvasDocument, type CanvasNode, type LibraryEvent } from '@cabinet/core';
import { ARROW_GAP, PLACE_GAP, boxesIntersect, growBox, nodeBox } from '@cabinet/core/canvas-place';
import { createCabinetMcpServer, INSTRUCTIONS } from '../src/server.ts';
import { FOREIGN_CANVAS, tempSample } from '../../core/test/helpers.ts';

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

async function setup(opts: { git?: boolean; canvases?: boolean; debounceMs?: number } = {}) {
  const t = tempSample({ canvases: opts.canvases });
  const lib = await Library.open(t.dir, { git: opts.git ?? false, debounceMs: opts.debounceMs ?? 50 });
  const server = createCabinetMcpServer({ lib: () => lib, agent: 'tester' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  cleanups.push(t.cleanup, () => lib.close(), () => client.close());
  const call = async (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const file = (slug = 'main'): CanvasDocument => JSON.parse(readFileSync(join(t.dir, 'canvases', `${slug}.canvas`), 'utf8'));
  return { client, lib, dir: t.dir, call, file };
}

/** No two cards overlap, and each new card keeps the placement gap from every other card or group. */
function expectNoOverlap(nodes: readonly CanvasNode[], added: readonly string[]) {
  for (const id of added) {
    const n = nodes.find((x) => x.id === id)!;
    for (const o of nodes) {
      if (o.id === id) continue;
      expect(boxesIntersect(growBox(nodeBox(o), PLACE_GAP - 1), nodeBox(n)), `${id} overlaps ${o.id}`).toBe(false);
    }
  }
}

describe('canvas MCP tools', () => {
  test('are listed and described in the server instructions and AGENTS.md', async () => {
    const { client } = await setup();
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['list_canvases', 'get_canvas', 'add_to_canvas']));
    expect(tools.find((t) => t.name === 'list_canvases')!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'get_canvas')!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'add_to_canvas')!.annotations?.readOnlyHint).toBeFalsy();
    expect(INSTRUCTIONS).toMatch(/add_to_canvas/);
    expect(client.getInstructions()).toMatch(/list_canvases/);
    const md = agentsMd();
    expect(md).toMatch(/add_to_canvas/);
    expect(md).not.toMatch(/no canvas MCP tools/);
    // The sample library's AGENTS.md is generated from the same template.
    expect(readFileSync(new URL('../../../sample-library/AGENTS.md', import.meta.url), 'utf8')).toBe(md);
  });

  test('list_canvases: name, slug, counts and last edit', async () => {
    const { call, lib } = await setup();
    lib.canvases.create('Listening room', 'you');
    const list = parse(await call('list_canvases', {}));
    expect(list).toEqual([
      { slug: 'listening-room', name: 'Listening room', path: 'canvases/listening-room.canvas', nodes: 0, arrows: 0, updated: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) },
      { slug: 'main', name: 'Main', path: 'canvases/main.canvas', nodes: 7, arrows: 4, updated: expect.any(String) },
    ]);
  });

  test('list_canvases seeds "Main" in a library that has none, like the app', async () => {
    const { call } = await setup({ canvases: false });
    expect(parse(await call('list_canvases', {}))).toEqual([expect.objectContaining({ slug: 'main', name: 'Main', nodes: 0, arrows: 0 })]);
  });

  test('get_canvas: cards with their items, groups with members, arrows spelled out', async () => {
    const { call, lib } = await setup();
    const c = parse(await call('get_canvas', { canvas: 'Main' }));
    expect(c).toMatchObject({ slug: 'main', name: 'Main', path: 'canvases/main.canvas', counts: { cards: 6, groups: 1, arrows: 4 } });
    expect(c.hash).toBe(lib.canvases.get('main').hash);
    const rooms = c.cards.find((x: any) => x.id === 'n-rooms');
    expect(rooms).toEqual({
      id: 'n-rooms',
      kind: 'item',
      item: expect.objectContaining({ slug: 'japanese-listening-rooms', title: 'Japanese listening rooms', type: 'article' }),
      file: 'sources/japanese-listening-rooms.md',
      x: 712,
      y: 104,
      width: 264,
      height: 144,
    });
    expect(c.cards.find((x: any) => x.id === 't-question')).toMatchObject({ kind: 'text', text: 'Quiet, or just calm?', style: 'plain' });
    expect(c.cards.find((x: any) => x.id === 'n-lamp').group).toBe('Lighting');
    expect(c.cards.find((x: any) => x.id === 'n-rooms').group).toBeUndefined();
    expect(c.groups).toEqual([expect.objectContaining({ id: 'g-lighting', label: 'Lighting', cards: ['n-lamp', 'n-bulb'] })]);
    expect(c.arrows.find((a: any) => a.id === 'e-supports')).toEqual({
      id: 'e-supports',
      from: 'n-rooms',
      to: 'n-bulb',
      label: 'Supports',
      direction: 'forward',
      reads: 'Japanese listening rooms → Supports → Choosing bulb colour temperature',
    });
    expect(c.arrows.find((a: any) => a.id === 'e-informs').reads).toBe('What makes a room calm → Informs → group “Lighting”');
    // Slug, file name and path all find the same canvas.
    for (const ref of ['main', 'MAIN', 'main.canvas', 'canvases/main.canvas']) expect(parse(await call('get_canvas', { canvas: ref })).slug).toBe('main');
  });

  test('get_canvas reads canvases from other tools: links, unknown node types, missing items, two-way arrows', async () => {
    const { call, dir } = await setup();
    writeFileSync(join(dir, 'canvases/foreign.canvas'), FOREIGN_CANVAS.replace('"toEnd":"arrow"', '"toEnd":"arrow","fromEnd":"arrow"'));
    writeFileSync(join(dir, 'canvases/missing.canvas'), JSON.stringify({ nodes: [{ id: 'm', type: 'file', file: 'sources/gone.md', x: 0, y: 0, width: 100, height: 100 }], edges: [] }));
    const c = parse(await call('get_canvas', { canvas: 'foreign' }));
    expect(c.cards.find((x: any) => x.id === 'n4')).toMatchObject({ kind: 'link', url: 'https://example.org/lamps' });
    expect(c.cards.find((x: any) => x.id === 'n5')).toMatchObject({ kind: 'other', type: 'knovum-embed' });
    expect(c.arrows[0]).toMatchObject({ direction: 'both', reads: 'Japanese listening rooms ↔ Supports ↔ “Quiet, or just calm?”' });
    expect(parse(await call('get_canvas', { canvas: 'missing' })).cards[0]).toMatchObject({ kind: 'missing_item', file: 'sources/gone.md' });
  });

  test('get_canvas: an unknown canvas names the ones that exist', async () => {
    const { call } = await setup();
    const r = await call('get_canvas', { canvas: 'nope' });
    expect(r.isError).toBe(true);
    expect(parse(r)).toMatch(/No canvas matches "nope". Canvases: Main \(main\)/);
    const unsafe = await call('get_canvas', { canvas: '../notes/vinyl-care' });
    expect(unsafe.isError).toBe(true);
  });

  test('add_to_canvas: places an item and a text card in a free spot, joined by a labelled arrow, keeping everything else', async () => {
    const { call, lib, file } = await setup();
    const before = file();
    const events: LibraryEvent[] = [];
    lib.on('event', (e: LibraryEvent) => e.kind === 'canvas' && events.push(e));
    const r = parse(
      await call('add_to_canvas', {
        canvas: 'Main',
        cards: [{ item: '[[vinyl-care]]' }, { text: 'Try a **2200K** filament bulb', color: '3' }],
        connect: [{ card: 'n-rooms', label: 'Supports' }],
      }),
    );
    expect(r).toMatchObject({ canvas: 'main', name: 'Main', changed: true, already_on_canvas: [] });
    expect(r.added).toHaveLength(2);
    expect(r.added[0]).toMatchObject({ kind: 'item', item: 'vinyl-care', title: lib.find('vinyl-care')!.title });
    expect(r.added[1]).toMatchObject({ kind: 'text', text: 'Try a **2200K** filament bulb' });
    expect(r.arrows).toHaveLength(2);

    const after = file();
    // Existing nodes, edges and their order are untouched; new ones are appended.
    expect(after.nodes.slice(0, before.nodes.length)).toEqual(before.nodes);
    expect(after.edges.slice(0, before.edges.length)).toEqual(before.edges);
    expect(after.cabinetName).toBe('Main');
    const [item, text] = after.nodes.slice(before.nodes.length);
    expect(item).toMatchObject({ id: r.added[0].id, type: 'file', file: 'notes/vinyl-care.md', width: 250, height: 150 });
    expect(text).toMatchObject({ id: r.added[1].id, type: 'text', text: 'Try a **2200K** filament bulb', color: '3' });
    expect(item.id).toMatch(/^[0-9a-f]{16}$/);
    for (const n of [item, text]) expect([n.x % 8, n.y % 8].map(Math.abs)).toEqual([0, 0]);
    expectNoOverlap(after.nodes, [item.id, text.id]);
    // Placed next to the card they connect to, not somewhere far away.
    const rooms = after.nodes.find((n) => n.id === 'n-rooms')!;
    expect(Math.min(item.x, text.x)).toBeGreaterThan(rooms.x);
    expect(Math.hypot(item.x - rooms.x, item.y - rooms.y)).toBeLessThan(800);
    // Joined cards stand in a column, with room for the arrow label between them and their card.
    expect(text.x).toBe(item.x);
    expect(text.y).toBeGreaterThan(item.y);
    for (const n of [item, text]) expect(boxesIntersect(growBox(nodeBox(rooms), ARROW_GAP - 1), nodeBox(n))).toBe(false);

    const edges = after.edges.slice(before.edges.length);
    expect(edges).toEqual([
      { id: r.arrows[0].id, fromNode: 'n-rooms', fromSide: expect.any(String), toNode: item.id, toSide: expect.any(String), toEnd: 'arrow', label: 'Supports' },
      { id: r.arrows[1].id, fromNode: 'n-rooms', fromSide: expect.any(String), toNode: text.id, toSide: expect.any(String), toEnd: 'arrow', label: 'Supports' },
    ]);
    expect(r.hash).toBe(lib.canvases.get('main').hash);
    // Announced like an app save, so an open canvas page reloads (or asks, with unsaved edits).
    expect(events).toEqual([expect.objectContaining({ kind: 'canvas', origin: 'app', author: 'agent:tester', path: 'canvases/main.canvas', data: { change: 'updated', slug: 'main' } })]);

    // get_canvas shows the result the way the page will.
    const c = parse(await call('get_canvas', { canvas: 'main' }));
    expect(c.arrows.map((a: any) => a.reads)).toContain(`Japanese listening rooms → Supports → ${lib.find('vinyl-care')!.title}`);
  });

  test('add_to_canvas: items already on the canvas are not added twice, arrows still reach them, and repeats change nothing', async () => {
    const { call, file } = await setup();
    const args = {
      canvas: 'main',
      cards: [{ item: 'japanese-listening-rooms' }, { item: 'vinyl-care' }, { item: 'vinyl-care' }],
      connect: [{ card: 'Quiet, or just calm?', label: 'Example of', direction: 'new_to_existing' }],
    };
    const r = parse(await call('add_to_canvas', args));
    expect(r.added.map((a: any) => a.item)).toEqual(['vinyl-care']);
    expect(r.already_on_canvas).toEqual([{ id: 'n-rooms', item: 'japanese-listening-rooms', title: 'Japanese listening rooms' }]);
    expect(r.arrows.map((a: any) => [a.from, a.to, a.label])).toEqual([
      [r.added[0].id, 't-question', 'Example of'],
      ['n-rooms', 't-question', 'Example of'],
    ]);
    const hash = r.hash;
    // The same call again: vinyl-care is now on the canvas too, and the arrows exist.
    const again = parse(await call('add_to_canvas', args));
    expect(again).toMatchObject({ changed: false, added: [], arrows: [], hash });
    expect(again.already_on_canvas.map((a: any) => a.item)).toEqual(['japanese-listening-rooms', 'vinyl-care']);
    expect(file().nodes.filter((n) => n.file === 'notes/vinyl-care.md')).toHaveLength(1);
  });

  test('add_to_canvas: connect and near accept a card id, an item on the canvas or a group label', async () => {
    const { call, file } = await setup();
    const r = parse(await call('add_to_canvas', { canvas: 'main', cards: [{ text: 'Shoji screens' }], connect: [{ card: 'Lighting', label: 'Part of', direction: 'new_to_existing' }, { card: '[[what-makes-a-room-calm]]' }] }));
    expect(r.arrows.map((a: any) => [a.from, a.to, a.label ?? null])).toEqual([
      [r.added[0].id, 'g-lighting', 'Part of'],
      ['n-calm', r.added[0].id, null],
    ]);
    const near = parse(await call('add_to_canvas', { canvas: 'main', cards: [{ item: 'sourdough-log' }], near: 'n-primer' }));
    const doc = file();
    const placed = doc.nodes.find((n) => n.id === near.added[0].id)!;
    const primer = doc.nodes.find((n) => n.id === 'n-primer')!;
    expect(near.arrows).toEqual([]);
    expect(Math.hypot(placed.x - primer.x, placed.y - primer.y)).toBeLessThan(600);
    expectNoOverlap(doc.nodes, [r.added[0].id, placed.id]);
  });

  test('add_to_canvas: many cards go in a tidy grid that overlaps nothing; an empty canvas starts at the origin', async () => {
    const { call, lib, file } = await setup();
    const slugs = ['akari-style-floor-lamp', 'how-a-record-is-cut', 'listening-bar-counter', 'morris-useful-beautiful', 'open-crumb-photo', 'record-fair-notes', 'single-tasking', 'sourdough-hydration', 'wabi-sabi-small-spaces'];
    const r = parse(await call('add_to_canvas', { canvas: 'main', cards: slugs.map((item) => ({ item })) }));
    expect(r.added).toHaveLength(9);
    expectNoOverlap(file().nodes, r.added.map((a: any) => a.id));
    expect(new Set(r.added.map((a: any) => a.x)).size).toBe(3);

    lib.canvases.create('Blank', 'you');
    const b = parse(await call('add_to_canvas', { canvas: 'Blank', cards: [{ text: 'First thought' }] }));
    expect(b.added[0]).toMatchObject({ x: -128, y: -72, width: 260, height: 140 });
    // Long text gets a bigger card.
    const long = parse(await call('add_to_canvas', { canvas: 'blank', cards: [{ text: 'word '.repeat(120) }] }));
    expect(long.added[0].width).toBeGreaterThan(260);
    expect(long.added[0].height).toBeGreaterThan(140);
    expectNoOverlap(file('blank').nodes, [b.added[0].id, long.added[0].id]);
  });

  test('add_to_canvas keeps unknown properties of canvases from other tools', async () => {
    const { call, dir, file } = await setup();
    writeFileSync(join(dir, 'canvases/foreign.canvas'), FOREIGN_CANVAS);
    const before = JSON.parse(FOREIGN_CANVAS);
    parse(await call('add_to_canvas', { canvas: 'foreign', cards: [{ item: 'vinyl-care' }], connect: [{ card: 'n5', label: 'Embeds' }] }));
    const after = file('foreign');
    expect(after.metadata).toEqual(before.metadata);
    expect(after.obsidianViewport).toEqual(before.obsidianViewport);
    const ids = before.nodes.map((n: any) => n.id);
    expect(after.nodes.slice(0, 5).map((n) => n.id)).toEqual(ids);
    expect(after.nodes.find((n) => n.id === 'n1')).toMatchObject({ knovumPinned: true, subpath: '#Content' });
    expect(after.nodes.find((n) => n.id === 'n5')).toMatchObject({ payload: { html: '<b>embed</b>', sizes: [1, 2.5, null] }, color: { r: 255 } });
    expect(after.edges[0]).toMatchObject({ id: 'e1', obsidianCurve: { bend: 0.4 } });
    expect(after.edges[1]).toMatchObject({ fromNode: 'n5', label: 'Embeds' });
  });

  test('add_to_canvas validates its input and writes nothing when it is wrong', async () => {
    const { call, lib } = await setup();
    const hash = lib.canvases.get('main').hash;
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ canvas: 'main', cards: [{ item: 'vinyl-care', text: 'both' }] }, /exactly one of "item".*or "text"/],
      [{ canvas: 'main', cards: [{}] }, /exactly one of/],
      [{ canvas: 'main', cards: [{ text: '   ' }] }, /exactly one of/],
      [{ canvas: 'main', cards: [] }, /cards/i],
      [{ canvas: 'main', cards: [{ text: 'x'.repeat(10_001) }] }, /text|10000|too/i],
      [{ canvas: 'main', cards: [{ text: 'hi', color: 'red' }] }, /color must be a preset/],
      [{ canvas: 'main', cards: [{ item: 'no-such-item' }] }, /No item matches "no-such-item"/],
      [{ canvas: 'nope', cards: [{ text: 'hi' }] }, /No canvas matches "nope"/],
      [{ canvas: 'main', cards: [{ text: 'hi' }], connect: [{ card: 'nobody' }] }, /No card on canvas "Main" matches "nobody"/],
      [{ canvas: 'main', cards: [{ text: 'hi' }], connect: [{ card: 'sourdough-log' }] }, /is not on canvas "Main"/],
      [{ canvas: 'main', cards: [{ text: 'hi' }], connect: [{ card: 'n-rooms', label: 'x'.repeat(201) }] }, /label|200|too/i],
      [{ canvas: 'main', cards: [{ text: 'hi' }], connect: [{ card: 'n-rooms', direction: 'sideways' }] }, /direction|existing_to_new/i],
      [{ canvas: 'main', cards: [{ text: 'hi' }], near: 'nobody' }, /No card on canvas/],
      [{ canvas: 'main', cards: Array.from({ length: 51 }, () => ({ text: 'x' })) }, /cards|50/i],
    ];
    for (const [args, message] of bad) {
      const r = await call('add_to_canvas', args);
      expect(r.isError, JSON.stringify(args).slice(0, 120)).toBe(true);
      expect(parse(r)).toMatch(message);
    }
    expect(lib.canvases.get('main').hash).toBe(hash);
  });

  test('add_to_canvas re-plans on the new version when the canvas changes between read and save', async () => {
    const { call, lib, file } = await setup();
    const store = lib.canvases;
    const save = store.save.bind(store);
    let raced = false;
    store.save = ((slug: string, input: unknown, opts: { baseHash?: string; message?: string } = {}, author?: string) => {
      if (!raced) {
        raced = true;
        // The owner moves a card in the app right before the agent's save lands.
        const doc = store.get(slug).doc;
        doc.nodes.find((n) => n.id === 'n-primer')!.x = 1200;
        save(slug, doc, {}, 'you');
      }
      return save(slug, input, opts, author);
    }) as typeof store.save;
    const r = parse(await call('add_to_canvas', { canvas: 'main', cards: [{ text: 'After the race' }] }));
    expect(r.changed).toBe(true);
    const doc = file();
    expect(doc.nodes.find((n) => n.id === 'n-primer')!.x).toBe(1200); // the owner's move is kept
    expect(doc.nodes.find((n) => n.id === r.added[0].id)).toMatchObject({ type: 'text', text: 'After the race' });
  });

  test('add_to_canvas is committed to git under the agent, with a message saying what changed', async () => {
    const { call, lib, dir } = await setup({ git: true });
    parse(await call('add_to_canvas', { canvas: 'main', cards: [{ item: 'vinyl-care' }, { text: 'Note' }], connect: [{ card: 'n-bulb', label: 'Supports' }] }));
    await lib.close();
    const log = await simpleGit(dir).log({ file: 'canvases/main.canvas' });
    expect(log.latest).toMatchObject({ author_name: 'agent:tester', message: 'agent:tester: add 2 cards and 2 arrows to canvas “Main”' });
  });

  test('remove_from_canvas: takes cards and their arrows off; items stay in the library, everything else is untouched', async () => {
    const { call, lib, file } = await setup();
    const before = file();
    const events: LibraryEvent[] = [];
    lib.on('event', (e: LibraryEvent) => events.push(e));
    const r = parse(await call('remove_from_canvas', { canvas: 'Main', cards: ['japanese-listening-rooms', 't-question'] }));
    // Reported in the order they stood on the canvas.
    expect(r.removed).toEqual([
      { id: 't-question', card: '“Quiet, or just calm?”' },
      { id: 'n-rooms', card: 'Japanese listening rooms' },
    ]);
    const gone = before.edges.filter((e) => [e.fromNode, e.toNode].some((id) => id === 'n-rooms' || id === 't-question'));
    expect(gone.length).toBeGreaterThan(0);
    expect(r.removed_arrows.map((a: any) => a.id)).toEqual(gone.map((e) => e.id));
    const after = file();
    expect(after.nodes).toEqual(before.nodes.filter((n) => n.id !== 'n-rooms' && n.id !== 't-question'));
    expect(after.edges).toEqual(before.edges.filter((e) => !gone.includes(e)));
    expect(r.hash).toBe(lib.canvases.get('main').hash);
    expect(lib.find('japanese-listening-rooms')).not.toBeNull();
    expect(events).toEqual([expect.objectContaining({ kind: 'canvas', author: 'agent:tester', data: { change: 'updated', slug: 'main' } })]);
  });

  test('remove_from_canvas: arrows alone, and a group without its cards', async () => {
    const { call, file } = await setup();
    const before = file();
    const r = parse(await call('remove_from_canvas', { canvas: 'main', arrows: ['e-supports'] }));
    expect(r).toMatchObject({ removed: [], removed_arrows: [{ id: 'e-supports', reads: 'Japanese listening rooms → Supports → Choosing bulb colour temperature' }] });
    expect(file().nodes).toEqual(before.nodes);
    expect(file().edges).toEqual(before.edges.filter((e) => e.id !== 'e-supports'));
    parse(await call('remove_from_canvas', { canvas: 'main', cards: ['Lighting'] }));
    expect(file().nodes).toEqual(before.nodes.filter((n) => n.id !== 'g-lighting'));
  });

  test('remove_from_canvas writes nothing when any reference is wrong or fits several cards', async () => {
    const { call, lib } = await setup();
    const doc = lib.canvases.get('main').doc;
    doc.nodes.push({ ...doc.nodes.find((n) => n.id === 'n-rooms')!, id: 'n-rooms-2', x: 4000 });
    lib.canvases.save('main', doc, {}, 'you');
    const hash = lib.canvases.get('main').hash;
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ canvas: 'main' }, /at least one card or arrow/],
      [{ canvas: 'main', cards: ['n-lamp', 'nobody'] }, /No card on canvas "Main" matches "nobody"/],
      [{ canvas: 'main', cards: ['n-lamp'], arrows: ['nope'] }, /No arrow on canvas "Main" has the id "nope"/],
      [{ canvas: 'main', cards: ['japanese-listening-rooms'] }, /matches 2 cards.*n-rooms, n-rooms-2/],
      [{ canvas: 'nope', cards: ['n-lamp'] }, /No canvas matches/],
    ];
    for (const [args, message] of bad) {
      const r = await call('remove_from_canvas', args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(parse(r)).toMatch(message);
    }
    expect(lib.canvases.get('main').hash).toBe(hash);
    // An id always names one card.
    expect(parse(await call('remove_from_canvas', { canvas: 'main', cards: ['n-rooms-2'] })).removed).toHaveLength(1);
  });

  test('remove_from_canvas keeps an edit the owner makes between its read and its save', async () => {
    const { call, lib, file } = await setup();
    const store = lib.canvases;
    const save = store.save.bind(store);
    let raced = false;
    store.save = ((slug: string, input: unknown, opts: { baseHash?: string; message?: string } = {}, author?: string) => {
      if (!raced) {
        raced = true;
        const doc = store.get(slug).doc;
        doc.nodes.find((n) => n.id === 'n-primer')!.x = 1200;
        save(slug, doc, {}, 'you');
      }
      return save(slug, input, opts, author);
    }) as typeof store.save;
    parse(await call('remove_from_canvas', { canvas: 'main', cards: ['n-rooms'] }));
    expect(file().nodes.find((n) => n.id === 'n-primer')!.x).toBe(1200);
    expect(file().nodes.some((n) => n.id === 'n-rooms')).toBe(false);
  });

  test('a text card written moments ago is committed before an agent removes it', async () => {
    const { call, lib, dir } = await setup({ git: true, debounceMs: 60_000 });
    const doc = lib.canvases.get('main').doc;
    doc.nodes.push({ id: 't-new', type: 'text', text: 'Only written here', x: 4000, y: 0, width: 260, height: 140 });
    lib.canvases.save('main', doc, {}, 'you');
    parse(await call('remove_from_canvas', { canvas: 'main', cards: ['t-new'] }));
    await lib.git!.flush();
    const git = simpleGit(dir);
    const log = (await git.log({ file: 'canvases/main.canvas' })).all;
    expect(log[0]).toMatchObject({ author_name: 'agent:tester', message: 'agent:tester: remove 1 card from canvas “Main”' });
    expect(log[1].author_name).toBe('you');
    expect(await git.show([`${log[0].hash}^:canvases/main.canvas`])).toContain('Only written here');
  });
});

describe('deleting over MCP', () => {
  test('the removing tools are marked destructive', async () => {
    const { client } = await setup();
    const tools = (await client.listTools()).tools;
    for (const name of ['remove_from_canvas', 'delete_canvas', 'delete_item']) expect(tools.find((t) => t.name === name)!.annotations?.destructiveHint, name).toBe(true);
  });

  test('delete_canvas: needs the current hash, keeps the items, and git can bring it back', async () => {
    const { call, lib, dir } = await setup({ git: true, debounceMs: 60_000 });
    const made = lib.canvases.create('Scratch', 'you'); // not committed yet
    const doc = made.doc;
    doc.nodes.push({ id: 'a', type: 'file', file: 'notes/vinyl-care.md', x: 0, y: 0, width: 250, height: 150 });
    lib.canvases.save('scratch', doc, {}, 'you');
    const stale = await call('delete_canvas', { canvas: 'Scratch', base_hash: made.hash });
    expect(stale.isError).toBe(true);
    expect(parse(stale)).toMatch(/not the version you read/);
    expect(lib.canvases.exists('scratch')).toBe(true);
    const { hash } = parse(await call('get_canvas', { canvas: 'Scratch' }));
    expect(parse(await call('delete_canvas', { canvas: 'Scratch', base_hash: hash }))).toMatchObject({ deleted: true, slug: 'scratch', name: 'Scratch', cards: 1 });
    expect(lib.canvases.exists('scratch')).toBe(false);
    expect(lib.canvases.exists('main')).toBe(true);
    expect(lib.find('vinyl-care')).not.toBeNull();
    const git = simpleGit(dir);
    const log = await git.log(['--', 'canvases/scratch.canvas']);
    expect(log.latest).toMatchObject({ author_name: 'agent:tester', message: 'agent:tester: delete canvas “Scratch”' });
    expect(await git.show([`${log.latest!.hash}^:canvases/scratch.canvas`])).toContain('vinyl-care');
  });

  test('delete_item: needs the current hash and reports the cards and links left behind', async () => {
    const { call, lib, dir } = await setup({ git: true, debounceMs: 60_000 });
    const note = lib.create({ type: 'note', title: 'Throwaway', body: 'Written a second ago' }, 'you');
    const linker = lib.create({ type: 'note', title: 'Linker', body: 'See [[throwaway]]' }, 'you');
    const card = parse(await call('add_to_canvas', { canvas: 'main', cards: [{ item: 'throwaway' }] })).added[0];
    lib.update(note.id, { body: 'Edited since' }, 'you');
    const stale = await call('delete_item', { ref: 'throwaway', base_hash: note.hash });
    expect(stale.isError).toBe(true);
    expect(parse(stale)).toMatch(/Conflict/);
    const { hash } = parse(await call('get_item', { ref: 'throwaway' }));
    const r = parse(await call('delete_item', { ref: 'throwaway', base_hash: hash }));
    expect(r).toMatchObject({ deleted: true, slug: 'throwaway', still_on_canvases: [{ canvas: 'main', name: 'Main', cards: [card.id] }], still_linked_from: [linker.slug] });
    expect(lib.find('throwaway')).toBeNull();
    // The card left behind can be removed by the id it reported.
    expect(parse(await call('remove_from_canvas', { canvas: 'main', cards: [card.id] })).removed).toHaveLength(1);
    const git = simpleGit(dir);
    const log = await git.log(['--', 'notes/throwaway.md']);
    expect(log.latest).toMatchObject({ author_name: 'agent:tester', message: 'agent:tester: delete “Throwaway”' });
    expect(await git.show([`${log.latest!.hash}^:notes/throwaway.md`])).toContain('Edited since');
  });

  test('delete_item takes the attached file too, and both can be brought back', async () => {
    const { call, lib, dir } = await setup({ git: true, debounceMs: 60_000 });
    const attachment = lib.saveAttachment(Buffer.from('scan'), 'scan.txt');
    const item = lib.create({ type: 'pdf', title: 'Old scan', frontmatter: { attachment } }, 'you');
    parse(await call('delete_item', { ref: item.id, base_hash: item.hash }));
    expect(existsSync(join(dir, attachment))).toBe(false);
    const git = simpleGit(dir);
    const { latest } = await git.log(['--', attachment]);
    expect(await git.show([`${latest!.hash}^:${attachment}`])).toBe('scan');
    expect((await git.log(['--', item.path])).latest!.hash).toBe(latest!.hash);
  });

  test('nothing is deleted when git could not bring it back', async () => {
    const { call, lib } = await setup(); // git off
    const item = lib.find('vinyl-care')!;
    for (const r of [await call('delete_item', { ref: 'vinyl-care', base_hash: item.hash }), await call('delete_canvas', { canvas: 'main', base_hash: lib.canvases.get('main').hash })]) {
      expect(r.isError).toBe(true);
      expect(parse(r)).toMatch(/Git history is off/);
    }
    expect(lib.find('vinyl-care')).not.toBeNull();
    expect(lib.canvases.exists('main')).toBe(true);

    const on = await setup({ git: true, debounceMs: 60_000 });
    on.lib.git!.snapshot = async () => false; // a git error
    const it = on.lib.find('vinyl-care')!;
    expect((await on.call('delete_item', { ref: 'vinyl-care', base_hash: it.hash })).isError).toBe(true);
    expect((await on.call('remove_from_canvas', { canvas: 'main', cards: ['n-lamp'] })).isError).toBe(true);
    expect(on.lib.find('vinyl-care')).not.toBeNull();
    expect(on.file().nodes.some((n) => n.id === 'n-lamp')).toBe(true);
  });
});
