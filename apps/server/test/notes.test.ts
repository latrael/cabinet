import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server.ts';
import { tempSample } from '../../../packages/core/test/helpers.ts';

let srv: RunningServer;
let dir: string;
let cleanup: () => void;

const api = async (path: string, method = 'GET', json?: unknown) => {
  const res = await fetch(srv.url + '/api/notes' + path, { method, headers: { 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: res.status, data: (await res.json()) as any };
};

beforeAll(async () => {
  ({ dir, cleanup } = tempSample());
  srv = await startServer({ library: dir, port: 0, quiet: true, webDist: null, git: true, gitDebounceMs: 50 });
});
afterAll(async () => {
  await srv?.close();
  cleanup?.();
});

test('folders and notes: create, list, move, rename, delete', async () => {
  expect((await api('/folders', 'POST', { path: 'Econ/Week 1' })).data.path).toBe('Econ/Week 1');
  expect((await api('/folders', 'POST', { path: 'Econ' })).status).toBe(400);
  const made = await api('', 'POST', { title: 'Elasticity', folder: 'Econ/Week 1', body: 'About [[vinyl-care]] in [[Econ/]].' });
  expect(made.status).toBe(201);
  expect(made.data.item.path).toBe('notes/Econ/Week 1/elasticity.md');
  const id = made.data.item.id;

  const tree = (await api('')).data;
  expect(tree.folders).toEqual(['Econ', 'Econ/Week 1']);
  expect(tree.notes.find((n: any) => n.id === id)).toMatchObject({ title: 'Elasticity', folder: 'Econ/Week 1' });
  expect(tree.notes.some((n: any) => n.slug === 'vinyl-care' && n.folder === '')).toBe(true);

  const folder = (await api('/folder?path=econ')).data;
  expect(folder).toMatchObject({ path: 'Econ', folders: ['Econ/Week 1'], notes: [] });
  expect(folder.backlinks.map((b: any) => b.id)).toEqual([id]);
  expect((await api('/folder?path=nope')).status).toBe(404);

  expect((await api(`/${id}/move`, 'POST', { folder: 'Econ' })).data.item.path).toBe('notes/Econ/elasticity.md');
  expect((await api('/folders', 'PUT', { from: 'Econ', to: 'Economics' })).data.path).toBe('Economics');
  expect((await api('/folder?path=Economics')).data.notes.map((n: any) => n.id)).toEqual([id]);
  expect((await api('/folders?path=Economics', 'DELETE')).data).toEqual({ deleted: 1 });
  expect(existsSync(join(dir, 'notes/Economics'))).toBe(false);
  expect((await api('/folders?path=', 'DELETE')).status).toBe(404);
  expect((await api('/folders?path=../sources', 'DELETE')).status).toBe(404);
  expect(existsSync(join(dir, 'sources'))).toBe(true);
});

test('links resolve in one request', async () => {
  await api('/folders', 'POST', { path: 'Stats' });
  const { refs } = (await api('/resolve', 'POST', { refs: ['vinyl-care', 'stats/', 'nothing here', 'Gone/'] })).data;
  expect(refs['vinyl-care']).toMatchObject({ kind: 'item', item: { slug: 'vinyl-care' } });
  expect(refs['stats/']).toEqual({ kind: 'folder', path: 'Stats' });
  expect(refs['nothing here']).toBeNull();
  expect(refs['Gone/']).toBeNull();
});

test('a dropped file is stored and served back, with ranges for video', async () => {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(1000).fill(7)], 'Lecture 1 (final).MOV', { type: 'video/quicktime' }));
  const res = await fetch(srv.url + '/api/notes/attachments', { method: 'POST', body: form });
  expect(res.status).toBe(201);
  const { path } = (await res.json()) as { path: string };
  expect(path).toMatch(/^attachments\/\d{4}\/\d\d\/[a-z0-9]+-lecture-1-final\.mov$/);
  const part = await fetch(`${srv.url}/files/${path}`, { headers: { range: 'bytes=0-99' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-type')).toBe('video/quicktime');
  expect((await part.arrayBuffer()).byteLength).toBe(100);
  expect((await fetch(srv.url + '/api/notes/attachments', { method: 'POST', body: new FormData() })).status).toBe(400);
});
