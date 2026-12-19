import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server.ts';
import { FOREIGN_CANVAS, tempSample, waitFor } from '../../../packages/core/test/helpers.ts';

let srv: RunningServer;
let cleanup: () => void;

const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(srv.url + path, { ...init, headers, body });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
};

const card = (id: string, file: string) => ({ id, type: 'file', file, x: 0, y: 0, width: 262, height: 140 });

async function commits() {
  await srv.ctx.lib.git!.flush();
  return srv.ctx.lib.git!.log(50);
}

beforeAll(async () => {
  const t = tempSample({ canvases: false });
  cleanup = t.cleanup;
  srv = await startServer({ library: t.dir, port: 0, quiet: true, webDist: null, git: true, gitDebounceMs: 30 });
});

afterAll(async () => {
  await srv?.close();
  cleanup?.();
});

describe('canvases API', () => {
  test('GET /api/canvases seeds "Main" and lists tiles', async () => {
    const r = await api('/api/canvases');
    expect(r.status).toBe(200);
    expect(r.data.canvases).toEqual([
      { slug: 'main', name: 'Main', path: 'canvases/main.canvas', updated: expect.any(String), nodeCount: 0, edgeCount: 0, preview: { bounds: null, nodes: [], edges: [] } },
    ]);
    expect((await commits()).some((c) => c.message === 'you: add canvas “Main”')).toBe(true);
  });

  test('create, read, save, rename, duplicate and delete, each committed with the right author', async () => {
    const tok = (await api('/api/settings/tokens', { method: 'POST', json: { name: 'mapper' } })).data;
    const agent = { authorization: `Bearer ${tok.token}` };

    const flush = () => srv.ctx.lib.git!.flush();
    const created = await api('/api/canvases', { method: 'POST', json: { name: 'Listening room' }, headers: agent });
    await flush();
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ slug: 'listening-room', name: 'Listening room', doc: { nodes: [], edges: [], cabinetName: 'Listening room' }, items: {} });
    expect((await api('/api/canvases', { method: 'POST', json: { name: 'Listening room' } })).data.slug).toBe('listening-room-2');
    await flush();

    const doc = {
      nodes: [card('n1', 'sources/japanese-listening-rooms.md'), card('n2', 'notes/never-existed.md'), { id: 'n3', type: 'link', url: 'https://example.org', x: 0, y: 300, width: 200, height: 80 }],
      edges: [
        { id: 'e1', fromNode: 'n1', toNode: 'n3', toEnd: 'arrow', label: 'Supports' },
        { id: 'e2', fromNode: 'n1', toNode: 'nowhere' },
      ],
    };
    const saved = await api('/api/canvases/listening-room', { method: 'PUT', json: { doc, baseHash: created.data.hash } });
    expect(saved.status).toBe(200);
    expect(saved.data.droppedEdges).toEqual(['e2']);
    await flush();
    expect(saved.data.doc.edges).toHaveLength(1);

    const got = await api('/api/canvases/listening-room');
    expect(got.status).toBe(200);
    expect(got.data.hash).toBe(saved.data.hash);
    expect(got.data.items).toEqual({
      'sources/japanese-listening-rooms.md': expect.objectContaining({
        missing: false,
        type: 'article',
        title: 'Japanese listening rooms',
        cover: 'attachments/2026/06/01hx-counter.png',
        why: expect.any(String),
        excerpt: expect.any(String),
      }),
      'notes/never-existed.md': { path: 'notes/never-existed.md', missing: true, exists: false },
    });

    const list = (await api('/api/canvases')).data.canvases;
    expect(list.find((c: any) => c.slug === 'listening-room')).toMatchObject({ nodeCount: 3, edgeCount: 1, preview: { edges: [{ fromNode: 'n1', toNode: 'n3' }] } });

    const renamed = await api('/api/canvases/listening-room/rename', { method: 'POST', json: { name: 'Quiet rooms' }, headers: agent });
    expect(renamed.status).toBe(200);
    expect(renamed.data).toMatchObject({ slug: 'quiet-rooms', name: 'Quiet rooms' });
    await flush();
    expect((await api('/api/canvases/listening-room')).status).toBe(404);

    const dup = await api('/api/canvases/quiet-rooms/duplicate', { method: 'POST' });
    expect(dup.status).toBe(201);
    expect(dup.data).toMatchObject({ slug: 'quiet-rooms-copy', name: 'Quiet rooms copy' });
    await flush();
    expect(dup.data.doc.nodes).toEqual(renamed.data.doc.nodes);
    const named = await api('/api/canvases/quiet-rooms/duplicate', { method: 'POST', json: { name: 'Second take' } });
    expect(named.data.slug).toBe('second-take');

    const del = await api('/api/canvases/quiet-rooms-copy', { method: 'DELETE', headers: agent });
    expect(del.data).toEqual({ ok: true });
    expect(existsSync(join(srv.ctx.lib.root, 'canvases/quiet-rooms-copy.canvas'))).toBe(false);
    expect((await api('/api/canvases/quiet-rooms-copy', { method: 'DELETE' })).status).toBe(404);

    const log = (await commits()).map((c) => [c.author, c.message]);
    expect(log).toEqual(
      expect.arrayContaining([
        ['agent:mapper', 'agent:mapper: add canvas “Listening room”'],
        ['you', 'you: edit canvas “Listening room”'],
        ['agent:mapper', 'agent:mapper: rename canvas “Listening room” → “Quiet rooms”'],
        ['you', 'you: add canvas “Quiet rooms copy”'],
        ['agent:mapper', 'agent:mapper: delete canvas “Quiet rooms copy”'],
      ]),
    );
  });

  test('a stale baseHash returns 409 with the current document', async () => {
    const c = (await api('/api/canvases', { method: 'POST', json: { name: 'Conflicts' } })).data;
    const first = await api('/api/canvases/conflicts', { method: 'PUT', json: { doc: { nodes: [card('a', 'notes/vinyl-care.md')], edges: [] }, baseHash: c.hash } });
    expect(first.status).toBe(200);
    const stale = await api('/api/canvases/conflicts', { method: 'PUT', json: { doc: { nodes: [], edges: [] }, baseHash: c.hash } });
    expect(stale.status).toBe(409);
    expect(stale.data).toMatchObject({ error: 'conflict', current: { slug: 'conflicts', hash: first.data.hash, doc: { nodes: [{ id: 'a' }] } } });
    expect(stale.data.current.items['notes/vinyl-care.md'].missing).toBe(false);
    // keep mine: save again on top of the current hash
    const mine = await api('/api/canvases/conflicts', { method: 'PUT', json: { doc: { nodes: [], edges: [] }, baseHash: stale.data.current.hash } });
    expect(mine.status).toBe(200);
    expect(mine.data.doc.nodes).toEqual([]);
  });

  test('a file with extra properties round-trips through the API', async () => {
    writeFileSync(join(srv.ctx.lib.root, 'canvases/obsidian.canvas'), FOREIGN_CANVAS);
    const got = (await api('/api/canvases/obsidian')).data;
    const saved = await api('/api/canvases/obsidian', { method: 'PUT', json: { doc: got.doc, baseHash: got.hash } });
    expect(saved.status).toBe(200);
    expect(JSON.parse(readFileSync(join(srv.ctx.lib.root, 'canvases/obsidian.canvas'), 'utf8'))).toEqual(JSON.parse(FOREIGN_CANVAS));
  });

  test('path traversal, oversized files and malformed JSON are rejected and never written', async () => {
    const c = (await api('/api/canvases', { method: 'POST', json: { name: 'Guarded' } })).data;
    const path = join(srv.ctx.lib.root, c.path);
    const before = readFileSync(path, 'utf8');

    // traversal in the slug
    for (const slug of ['..%2Fnotes%2Fvinyl-care', '..', '.hidden']) {
      const r = await api(`/api/canvases/${slug}`, { method: 'PUT', json: { doc: { nodes: [], edges: [] } } });
      expect([400, 404]).toContain(r.status);
    }
    const trav = await api('/api/canvases/..%2Fnotes%2Fvinyl-care');
    expect(trav.status).toBe(400);
    expect(trav.data).toMatchObject({ error: 'invalid_canvas', code: 'unsafe_path' });
    expect(existsSync(join(srv.ctx.lib.root, 'notes/vinyl-care.canvas'))).toBe(false);

    // traversal in a file node
    const unsafe = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: [card('a', '../../etc/passwd')], edges: [] } } });
    expect(unsafe.status).toBe(400);
    expect(unsafe.data).toMatchObject({ code: 'unsafe_path', message: expect.stringMatching(/outside the library/) });

    // malformed JSON body
    const bad = await api('/api/canvases/guarded', { method: 'PUT', body: '{"doc": {', headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(400);
    expect(bad.data).toMatchObject({ code: 'malformed_json' });

    // invalid document
    const invalid = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: [{ id: 'a', type: 'text', x: 0 }] } } });
    expect(invalid.status).toBe(400);
    expect(invalid.data.issues.length).toBeGreaterThan(1);

    // duplicate ids
    const dupIds = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: [card('a', 'notes/x.md'), card('a', 'notes/y.md')], edges: [] } } });
    expect(dupIds.data.issues).toContain('Duplicate node id "a"');

    // over 2 MB
    const huge = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: [{ id: 'a', type: 'text', text: 'x'.repeat(2.2 * 1024 * 1024), x: 0, y: 0, width: 1, height: 1 }], edges: [] } } });
    expect(huge.status).toBe(413);
    expect(huge.data).toMatchObject({ error: 'too_large', code: 'too_large' });
    const justOver = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: [{ id: 'a', type: 'text', text: 'x'.repeat(2 * 1024 * 1024 - 50), x: 0, y: 0, width: 1, height: 1 }], edges: [] } } });
    expect(justOver.status).toBe(413);

    // too many nodes
    const many = Array.from({ length: 5001 }, (_, i) => ({ id: 'n' + i, type: 'text', text: '', x: 0, y: 0, width: 1, height: 1 }));
    const tooMany = await api('/api/canvases/guarded', { method: 'PUT', json: { doc: { nodes: many, edges: [] } } });
    expect(tooMany.status).toBe(400);
    expect(tooMany.data.code).toBe('too_many_nodes');

    // names
    expect((await api('/api/canvases', { method: 'POST', json: { name: '  ' } })).status).toBe(400);
    expect((await api('/api/canvases/guarded/rename', { method: 'POST', json: {} })).status).toBe(400);

    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  test('unknown canvases are 404', async () => {
    expect((await api('/api/canvases/nope')).status).toBe(404);
    expect((await api('/api/canvases/nope', { method: 'PUT', json: { doc: { nodes: [], edges: [] } } })).status).toBe(404);
    expect((await api('/api/canvases/nope/rename', { method: 'POST', json: { name: 'x' } })).status).toBe(404);
    expect((await api('/api/canvases/nope/duplicate', { method: 'POST' })).status).toBe(404);
  });

  test('renaming an item through the API updates canvases that show it', async () => {
    const c = (await api('/api/canvases', { method: 'POST', json: { name: 'Follows renames', doc: { nodes: [card('a', 'notes/what-makes-a-room-calm.md')], edges: [] } } })).data;
    expect(c.items['notes/what-makes-a-room-calm.md'].missing).toBe(false);
    const item = (await api('/api/items/what-makes-a-room-calm')).data.item;
    const r = await api(`/api/items/${item.id}/rename`, { method: 'POST', json: { name: 'Calm rooms' } });
    expect(r.status).toBe(200);
    const after = (await api('/api/canvases/follows-renames')).data;
    expect(after.doc.nodes[0].file).toBe('notes/calm-rooms.md');
    expect(after.items['notes/calm-rooms.md']).toMatchObject({ missing: false, id: item.id });
  });

  test('GET /api/items/:id/canvases lists the canvases that show an item, following saves, renames and deletes', async () => {
    const item = (await api('/api/items/vinyl-care')).data.item;
    const list = async () => (await api(`/api/items/${item.id}/canvases`)).data.canvases;
    expect(await api(`/api/items/${item.id}/canvases`)).toEqual({ status: 200, data: { canvases: [] } });
    // by slug as well as by id, like GET /api/items/:id
    expect((await api('/api/items/vinyl-care/canvases')).status).toBe(200);
    expect((await api('/api/items/no-such-item/canvases')).status).toBe(404);

    const a = (await api('/api/canvases', { method: 'POST', json: { name: 'Turntable corner', doc: { nodes: [card('v1', item.path), card('v2', item.path)], edges: [] } } })).data;
    const b = (await api('/api/canvases', { method: 'POST', json: { name: 'Another board', doc: { nodes: [card('v3', item.path)], edges: [] } } })).data;
    expect(await list()).toEqual([
      { slug: b.slug, name: 'Another board', path: `canvases/${b.slug}.canvas`, nodeIds: ['v3'] },
      { slug: a.slug, name: 'Turntable corner', path: `canvases/${a.slug}.canvas`, nodeIds: ['v1', 'v2'] },
    ]);

    await api(`/api/canvases/${a.slug}`, { method: 'PUT', json: { doc: { nodes: [card('v2', item.path)], edges: [] }, baseHash: a.hash } });
    await api(`/api/canvases/${b.slug}/rename`, { method: 'POST', json: { name: 'Zed board' } });
    expect((await list()).map((c: { slug: string; nodeIds: string[] }) => `${c.slug}:${c.nodeIds}`)).toEqual([`${a.slug}:v2`, 'zed-board:v3']);

    const renamed = (await api(`/api/items/${item.id}/rename`, { method: 'POST', json: { name: 'Caring for vinyl' } })).data;
    expect(renamed.item.path).toBe('notes/caring-for-vinyl.md');
    expect((await list()).map((c: { slug: string }) => c.slug)).toEqual([a.slug, 'zed-board']);

    await api(`/api/canvases/${a.slug}`, { method: 'DELETE' });
    await api('/api/canvases/zed-board', { method: 'DELETE' });
    expect(await list()).toEqual([]);
  });

  test('device tokens cannot reach canvases', async () => {
    const d = (await api('/api/settings/devices', { method: 'POST', json: { name: 'Phone' } })).data;
    expect((await api('/api/canvases', { headers: { authorization: `Bearer ${d.token}` } })).status).toBe(403);
    expect((await api('/api/items/vinyl-care/canvases', { headers: { authorization: `Bearer ${d.token}` } })).status).toBe(403);
  });
});

describe('canvas live updates', () => {
  test('SSE pushes app saves and external edits of .canvas files', async () => {
    const c = (await api('/api/canvases', { method: 'POST', json: { name: 'Live' } })).data;
    const ac = new AbortController();
    const res = await fetch(srv.url + '/api/events', { signal: ac.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const read = async (re: RegExp) => {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && !re.test(buf)) {
        const { value } = await reader.read();
        buf += dec.decode(value);
      }
    };
    await read(/event: hello/);
    await api('/api/canvases/live', { method: 'PUT', json: { doc: { nodes: [card('a', 'notes/vinyl-care.md')], edges: [] }, baseHash: c.hash } });
    await read(/"kind":"canvas"[^\n]*"origin":"app"/);
    expect(buf).toMatch(/"kind":"canvas","path":"canvases\/live.canvas","origin":"app","data":\{"change":"updated","slug":"live"\}/);

    const p = join(srv.ctx.lib.root, 'canvases/live.canvas');
    writeFileSync(p, '{"nodes":[],"edges":[],"cabinetName":"Live"}\n');
    await read(/"kind":"canvas"[^\n]*"origin":"disk"/);
    ac.abort();
    expect(buf).toMatch(/"origin":"disk","data":\{"change":"updated","slug":"live"\}/);
    await waitFor(() => srv.ctx.lib.canvases.get('live').doc.nodes.length === 0);
  });

  test('link-notes turns mirroring on and off (#48)', async () => {
    const created = await api('/api/canvases', {
      method: 'POST',
      json: { name: 'Mirror', doc: { nodes: [card('a', 'notes/sourdough-log.md'), card('b', 'projects/sourdough.md')], edges: [{ id: 'e1', fromNode: 'a', toNode: 'b', label: 'also' }] } },
    });
    expect(created.status).toBe(201);
    const bad = await api('/api/canvases/mirror/link-notes', { method: 'POST', json: { on: 'yes' } });
    expect(bad.status).toBe(400);
    const on = await api('/api/canvases/mirror/link-notes', { method: 'POST', json: { on: true } });
    expect(on.status).toBe(200);
    expect(on.data.doc.cabinetLinkNotes).toBe(true);
    const note = () => readFileSync(join(srv.ctx.lib.root, 'notes/sourdough-log.md'), 'utf8');
    expect(note()).toContain('## Canvas links\n- [[sourdough]]: also');
    const off = await api('/api/canvases/mirror/link-notes', { method: 'POST', json: { on: false } });
    expect(off.data.doc.cabinetLinkNotes).toBeUndefined();
    expect(note()).not.toContain('Canvas links');
  });
  test('tidy plans a layout for the open document without saving it', async () => {
    const doc = { nodes: [card('b', 'notes/what-makes-a-room-calm.md'), { id: 'a', type: 'text', text: 'Start', x: 700, y: -300, width: 260, height: 140 }], edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'leads to' }] };
    const c = (await api('/api/canvases', { method: 'POST', json: { name: 'Tidy me', doc } })).data;
    const before = readFileSync(join(srv.ctx.lib.root, c.path), 'utf8');
    const r = await api(`/api/canvases/${c.slug}/tidy`, { method: 'POST', json: { doc: c.doc } });
    expect(r.status).toBe(200);
    expect(r.data.plan.flows).toBe(1);
    expect(r.data.plan.nodes.a.x).toBeLessThan(r.data.plan.nodes.b.x);
    expect(r.data.plan.edges.e).toEqual({ fromSide: 'right', toSide: 'left' });
    expect(readFileSync(join(srv.ctx.lib.root, c.path), 'utf8')).toBe(before);
    // Without a body it plans the saved document.
    expect((await api(`/api/canvases/${c.slug}/tidy`, { method: 'POST' })).data.plan.nodes.b).toEqual(r.data.plan.nodes.b);
    expect((await api(`/api/canvases/${c.slug}/tidy`, { method: 'POST', json: { doc: { nodes: 'nope' } } })).status).toBe(400);
    expect((await api('/api/canvases/missing/tidy', { method: 'POST' })).status).toBe(404);
  });
});
