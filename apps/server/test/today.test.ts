import { afterEach, describe, expect, test, vi } from 'vitest';
import { Hono } from 'hono';
import { buildContext } from '../src/server.ts';
import { itemStatusRoutes, relatedLines, todayRoutes } from '../src/today.ts';
import type { ServerContext, Vars } from '../src/context.ts';
import { tempSample } from '../../../packages/core/test/helpers.ts';

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

async function context(): Promise<ServerContext> {
  const t = tempSample();
  const ctx = await buildContext({
    library: t.dir,
    watch: false,
    git: false,
    quiet: true,
    webDist: null,
  });
  cleanups.push(t.cleanup, async () => {
    ctx.jobs.stop();
    await ctx.jobs.idle();
    ctx.lib.close();
  });
  return ctx;
}

function appFor(ctx: ServerContext) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('author', 'you');
    await next();
  });
  app.route('/api/today', todayRoutes(ctx));
  app.route('/api/items', itemStatusRoutes(ctx));
  const call = async (path: string, init?: { method?: string; json?: unknown }) => {
    const res = await app.request(path, {
      method: init?.method ?? 'GET',
      headers: init?.json ? { 'content-type': 'application/json' } : undefined,
      body: init?.json ? JSON.stringify(init.json) : undefined,
    });
    return { status: res.status, data: (await res.json()) as any };
  };
  return call;
}

describe('Today API', () => {
  test('lists inbox items with summaries, connections, sources and things from the past', async () => {
    const ctx = await context();
    const lib = ctx.lib;
    const call = appFor(ctx);
    const akari = lib.find('akari-style-floor-lamp')!;
    const mail = lib.create({
      type: 'link',
      title: 'Paper lamp workshop',
      body: 'Paper lamp and lantern workshop.\n',
      status: 'inbox',
      captured_via: 'email',
      frontmatter: { summary: 'A workshop on paper lamps.' },
    });
    lib.linkItems(mail.id, akari.id, 'cabinet', 'both about paper floor lamps');
    await new Promise((r) => setTimeout(r, 5));
    const thought = lib.create({
      type: 'text',
      title: 'Warm light at night',
      body: 'I want warm paper lamp light at night.\n',
      status: 'inbox',
      captured_via: 'device',
      frontmatter: { category: 'thought' },
    });
    await new Promise((r) => setTimeout(r, 5));
    lib.create({
      type: 'note',
      title: 'A note I wrote',
      body: 'mine\n',
      status: 'library',
    });

    const r = await call('/api/today');
    expect(r.status).toBe(200);
    const t = r.data;
    expect(t.since).toBeNull();
    expect(t.items[0].item.id).toBe(thought.id);
    expect(t.items[1].item.id).toBe(mail.id);
    expect(t.inboxCount).toBe(t.items.length);
    expect(t.items.every((i: any) => i.item.status === 'inbox')).toBe(true);
    expect(t.items[1].summary).toBe('A workshop on paper lamps.');
    expect(t.items[1].item.excerpt).toBe('A workshop on paper lamps.');
    expect(t.items[1].connections).toEqual([
      {
        item: expect.objectContaining({ id: akari.id }),
        reason: 'both about paper floor lamps',
      },
    ]);
    expect(t.items[0].connections).toEqual([]);
    expect(t.sources.email).toBe(1);
    expect(t.sources.device).toBe(1);
    expect(t.lastCapture).toBe(lib.read(thought.id).created);
    expect(typeof t.pending).toBe('number');

    expect(t.past.length).toBeGreaterThan(0);
    expect(t.past.length).toBeLessThanOrEqual(2);
    expect(new Set(t.past.map((p: any) => p.item.id)).size).toBe(t.past.length);
    for (const p of t.past) {
      expect(p.item.status).toBe('library');
      expect(Date.now() - Date.parse(p.item.created)).toBeGreaterThan(14 * 24 * 3600_000);
      expect(t.items.some((i: any) => i.item.id === p.because.id)).toBe(true);
      expect(p.reason).toMatch(/^same topic as |^both about paper floor lamps$/);
    }
    const viaLink = t.past.find((p: any) => p.item.id === akari.id && p.because.id === mail.id);
    if (viaLink) expect(viaLink.reason).toBe('both about paper floor lamps');

    expect((await call('/api/today/seen', { method: 'POST' })).data).toEqual({
      ok: true,
    });
    const again = await call('/api/today');
    expect(Date.parse(again.data.since)).toBeGreaterThan(Date.now() - 10_000);
  });

  test('a daily note and a project are never the thing from the past', async () => {
    const ctx = await context();
    const lib = ctx.lib;
    for (const i of lib.index.list({ status: 'inbox', limit: 100 }).items) lib.update(i.id, { frontmatter: { status: 'library' } });
    const old = '2025-01-02T10:00:00.000Z';
    const lamp = { body: 'Paper lamp, warm paper lantern light.\n', status: 'library' as const };
    const project = lib.create({ ...lamp, type: 'note', title: 'Build a paper lamp', created: old, frontmatter: { kind: 'project' } });
    const day = lib.create({ ...lamp, type: 'note', title: 'January 1, 2027', frontmatter: { kind: 'day' } });
    lib.create({ ...lamp, type: 'text', title: 'Warm light at night' });

    const { past } = (await appFor(ctx)('/api/today')).data;
    expect(past.length).toBeGreaterThan(0);
    for (const p of past) {
      expect(p.item.id).not.toBe(project.id);
      expect(p.because.id).not.toBe(day.id);
    }
  });

  test('keep and archive move items out of the inbox', async () => {
    const ctx = await context();
    const call = appFor(ctx);
    const a = ctx.lib.create({
      type: 'text',
      title: 'Keep me',
      body: 'keep\n',
      status: 'inbox',
    });
    const b = ctx.lib.create({
      type: 'text',
      title: 'Archive me',
      body: 'archive\n',
      status: 'inbox',
    });
    const kept = await call(`/api/items/${a.id}/status`, {
      method: 'POST',
      json: { status: 'library' },
    });
    expect(kept.status).toBe(200);
    expect(kept.data.item.status).toBe('library');
    expect(kept.data.backlinks).toBeDefined();
    expect(
      (
        await call(`/api/items/${b.slug}/status`, {
          method: 'POST',
          json: { status: 'archived' },
        })
      ).data.item.status,
    ).toBe('archived');
    const ids = (await call('/api/today')).data.items.map((i: any) => i.item.id);
    expect(ids).not.toContain(a.id);
    expect(ids).not.toContain(b.id);
    expect(
      (
        await call(`/api/items/${a.id}/status`, {
          method: 'POST',
          json: { status: 'gone' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('/api/items/no-such-item/status', {
          method: 'POST',
          json: { status: 'library' },
        })
      ).status,
    ).toBe(404);
  });
});

describe('server startup', () => {
  test('resumes jobs left in state.sqlite by a previous run', async () => {
    const t = tempSample();
    cleanups.push(t.cleanup);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({}, { status: 503 })),
    );
    const first = await buildContext({
      library: t.dir,
      watch: false,
      git: false,
      quiet: true,
      webDist: null,
    });
    const item = first.lib.create({
      type: 'link',
      title: 'lamps — example.com',
      body: '',
      status: 'inbox',
      frontmatter: {
        source: { url: 'https://example.com/lamps' },
        extraction: 'pending',
      },
    });
    first.lib.state.addJob({
      key: `extract:${item.id}`,
      kind: 'extract',
      itemId: item.id,
      author: 'you',
      label: 'Fetching',
    });
    first.jobs.stop();
    first.lib.close();

    const ctx = await buildContext({
      library: t.dir,
      watch: false,
      git: false,
      quiet: true,
      webDist: null,
    });
    cleanups.push(() => ctx.lib.close());
    await ctx.jobs.idle();
    expect(ctx.lib.read(item.id).frontmatter.extraction).toBe('failed');
    expect(ctx.lib.state.storedJobs()).toEqual([]);
  });
});

describe('relatedLines', () => {
  test('reads [[slug]]: reason lines', () => {
    expect(relatedLines('Intro\n\n## Related\n- [[a-thing]]: both about lamps\n- [[b|B]]\n* [[c]] — similar topic\n\n## Content\nx')).toEqual([
      { target: 'a-thing', reason: 'both about lamps' },
      { target: 'b', reason: undefined },
      { target: 'c', reason: 'similar topic' },
    ]);
  });
});
