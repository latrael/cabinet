import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { profileFor } from '@cabinet/core';
import { startServer, type RunningServer } from '../src/server.ts';
import { tempSample } from '../../../packages/core/test/helpers.ts';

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
  return { status: res.status, data: await res.json() };
};

beforeAll(async () => {
  const t = tempSample();
  cleanup = t.cleanup;
  srv = await startServer({ library: t.dir, port: 0, quiet: true, webDist: null, git: true, gitDebounceMs: 50 });
});

afterAll(async () => {
  await srv?.close();
  cleanup?.();
});

describe('profile API', () => {
  test('read, save with a base hash, conflict on a stale one', async () => {
    const empty = await api('/api/profile');
    expect(empty.data).toMatchObject({ exists: false, injected: '', cap: 1500 });
    const saved = await api('/api/profile', { method: 'PUT', json: { text: '# How I work\n\n## Who I am\nBuilder.\n' } });
    expect(saved.status).toBe(200);
    expect(saved.data.injected).toContain('Builder.');
    expect(saved.data.injectedBytes).toBeGreaterThan(0);
    const next = await api('/api/profile', { method: 'PUT', json: { text: '# How I work\n\n## Who I am\nBuilder of tools.\n', baseHash: saved.data.hash } });
    expect(next.status).toBe(200);
    const stale = await api('/api/profile', { method: 'PUT', json: { text: '# nope\n', baseHash: saved.data.hash } });
    expect(stale.status).toBe(409);
    expect(stale.data.error).toBe('conflict');
    await srv.ctx.lib.git!.flush();
    const log = await srv.ctx.lib.git!.log(10);
    expect(log.some((c) => c.message.includes('profile'))).toBe(true);
  });

  test('suggestions: list, accept with an edit, dismiss', async () => {
    const p = profileFor(srv.ctx.lib);
    const a = p.suggest({ section: 'Who I am', change: 'Likes tables.', reason: 'Said so', agent: 'claude' });
    const b = p.suggest({ section: 'How I want AI to work with me', change: 'Ask before deleting.', reason: 'Said so', agent: 'codex' });
    const list = await api('/api/profile/suggestions');
    expect(list.data.suggestions.map((s: any) => s.id).sort()).toEqual([a.id, b.id].sort());
    const accepted = await api(`/api/profile/suggestions/${a.id}/accept`, { method: 'POST', json: { change: 'Likes tables when comparing.' } });
    expect(accepted.status).toBe(200);
    expect(accepted.data.text).toContain('Likes tables when comparing.');
    expect((await api(`/api/profile/suggestions/${b.id}/dismiss`, { method: 'POST' })).data.ok).toBe(true);
    expect((await api('/api/profile/suggestions')).data.suggestions).toHaveLength(0);
    expect((await api(`/api/profile/suggestions/${b.id}/dismiss`, { method: 'POST' })).status).toBe(404);
  });

  test('creating memory, project or collection items is refused', async () => {
    for (const type of ['memory', 'project', 'collection']) {
      const r = await api('/api/items', { method: 'POST', json: { type, title: 'x' } });
      expect(r.status, type).toBe(400);
    }
    expect((await fetch(srv.url + '/api/memory/proposals')).status).toBe(404);
  });
});
