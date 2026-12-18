import { Hono } from 'hono';
import { ConflictError, NotFoundError, profileFor } from '@cabinet/core';
import type { ServerContext, Vars } from './context.ts';

/** Settings → Profile: the owner's "how I work" page and agents' pending suggestions (PRD §7). */
export function profileRoutes(ctx: ServerContext) {
  const r = new Hono<Vars>();
  const fail = (e: unknown) => {
    if (e instanceof ConflictError) return { status: 409 as const, body: { error: 'conflict', message: e.message, current: e.current } };
    if (e instanceof NotFoundError) return { status: 404 as const, body: { error: 'not_found', message: e.message } };
    return { status: 400 as const, body: { error: 'bad_request', message: e instanceof Error ? e.message : String(e) } };
  };
  const ownerOnly = (via: string) => via !== 'token' && via !== 'device';

  r.get('/', (c) => c.json(profileFor(ctx.lib).view()));

  r.put('/', async (c) => {
    if (!ownerOnly(c.get('via'))) return c.json({ error: 'forbidden', message: 'Agents can only suggest profile edits' }, 403);
    try {
      const { text, baseHash } = await c.req.json<{ text: string; baseHash?: string }>();
      if (typeof text !== 'string') throw new Error('text is required');
      return c.json(profileFor(ctx.lib).save(text, c.get('author'), { baseHash: baseHash || undefined }));
    } catch (e) {
      const f = fail(e);
      return c.json(f.body, f.status);
    }
  });

  r.get('/suggestions', (c) => c.json({ suggestions: profileFor(ctx.lib).suggestions() }));

  r.post('/suggestions/:id/accept', async (c) => {
    if (!ownerOnly(c.get('via'))) return c.json({ error: 'forbidden', message: 'Only the owner can accept a suggestion' }, 403);
    try {
      const body = await c.req.json<{ change?: string }>().catch(() => ({}) as { change?: string });
      return c.json(profileFor(ctx.lib).accept(c.req.param('id'), c.get('author'), body.change));
    } catch (e) {
      const f = fail(e);
      return c.json(f.body, f.status);
    }
  });

  r.post('/suggestions/:id/dismiss', (c) => {
    if (!ownerOnly(c.get('via'))) return c.json({ error: 'forbidden', message: 'Only the owner can dismiss a suggestion' }, 403);
    try {
      profileFor(ctx.lib).dismiss(c.req.param('id'));
      return c.json({ ok: true });
    } catch (e) {
      const f = fail(e);
      return c.json(f.body, f.status);
    }
  });

  return r;
}
