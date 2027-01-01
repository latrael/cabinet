import { Hono, type Context } from 'hono';
import {
  dailyFinds,
  dayOf,
  hasFilters,
  isDay,
  isDue,
  kindMatch,
  ITEM_TYPES,
  layoutRefs,
  matchesFind,
  NotFoundError,
  parseFind,
  parseRef,
  safeZone,
  shortTitle,
  kindOf,
  StaleError,
  ConflictError,
  type Find,
  type FindQuery,
  type HomeColumn,
  type ItemSummary,
  type Ref,
  type SearchHit,
  type TaskView,
} from '@cabinet/core';
import { itemDetail } from './app.ts';
import type { ServerContext, Vars } from './context.ts';

type Ctx = Context<Vars>;

/** kv key in state.sqlite: the owner's time zone, for agents and jobs that ask what day it is. */
export const ZONE_KEY = 'timeZone';

function failed(c: Ctx, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof StaleError) return c.json({ error: 'stale', message }, 409);
  if (e instanceof ConflictError) return c.json({ error: 'conflict', message, current: e.current }, 409);
  return c.json({ error: e instanceof NotFoundError ? 'not_found' : 'bad_request', message }, e instanceof NotFoundError ? 404 : 400);
}

const tryIt = (fn: (c: Ctx) => unknown) => async (c: Ctx) => {
  try {
    return c.json((await fn(c)) as object);
  } catch (e) {
    return failed(c, e);
  }
};

/** What the browser says its time zone is (`?tz=`), remembered for the times nobody says. */
export function zone(ctx: ServerContext, c?: Ctx): string | undefined {
  const asked = safeZone(c?.req.query('tz'));
  const known = ctx.lib.state.get(ZONE_KEY);
  if (asked && asked !== known) ctx.lib.state.set(ZONE_KEY, asked);
  return asked ?? safeZone(known);
}

export type FindView = Omit<Find, 'items'> & { items: ItemSummary[] };

/** Finds whose items are still there. */
export function findViews(ctx: ServerContext, status: Find['status'] = 'new'): FindView[] {
  return ctx.lib.state.finds(status).flatMap((f) => {
    const items = ctx.lib.index.getSummaries(f.items);
    return items.length === f.items.length ? [{ ...f, items }] : [];
  });
}

/** Kinds, Home and the pins, tasks, days, finds and the search box. Mounted at `/api`. */
export function homeRoutes(ctx: ServerContext) {
  const app = new Hono<Vars>();
  const lib = () => ctx.lib;

  // ------------------------------------------------------------ kinds

  app.get(
    '/kinds',
    tryIt(() => {
      const suggested = Object.entries(lib().kindSuggestions());
      return { ...lib().kindsDoc(), counts: lib().kindCounts(), suggested: Object.fromEntries(suggested.map(([kind, items]) => [kind, items.length])) };
    }),
  );

  app.put(
    '/kinds',
    tryIt(async (c) => {
      const { kinds, baseHash } = await c.req.json<{ kinds: unknown; baseHash?: string }>();
      lib().saveKinds(kinds, c.get('author'), baseHash);
      return lib().kindsDoc();
    }),
  );

  /** Items that look like they are of this kind but don't say so. */
  app.get('/kinds/:id/suggested', tryIt((c) => ({ items: lib().kindSuggestions()[c.req.param('id')!] ?? [] })));

  /** Make items of a kind (`null`: the one for their type), or with `refuse`, don't suggest one for them again. */
  app.post(
    '/kinds/assign',
    tryIt(async (c) => {
      const { ids, kind, refuse } = await c.req.json<{ ids: string[]; kind?: string | null; refuse?: boolean }>();
      if (!Array.isArray(ids) || !ids.length) throw new Error('Say which items');
      if (refuse) {
        lib().refuseKind(ids);
        return { ok: true, items: [] };
      }
      const k = kind ? lib().kinds().find((x) => x.id === kind) : undefined;
      if (kind && !k) throw new Error(`There is no kind called “${kind}”`);
      const items = ids.map((id) => lib().update(id, { frontmatter: { kind: k?.id ?? null } as never }, c.get('author'), k ? `make “${lib().read(id).title}” a ${k.name.toLowerCase()}` : undefined));
      return { ok: true, items: lib().index.getSummaries(items.map((i) => i.id)) };
    }),
  );

  /** A few items at once, for lists that only know their ids. */
  app.get('/summaries', tryIt((c) => ({ items: lib().index.getSummaries((c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 200)) })));

  // ------------------------------------------------------------ Home and the pins

  /** The items the refs name, by ref. A ref to something deleted is missing. */
  const resolveRefs = (refs: Ref[]) => {
    const ids = refs.flatMap((ref) => {
      const r = parseRef(ref);
      return r?.type === 'item' ? [r.value] : [];
    });
    return Object.fromEntries(lib().index.getSummaries(ids).map((i) => [`item:${i.id}`, i]));
  };

  const layoutView = () => {
    const doc = lib().layoutDoc();
    return { ...doc, items: resolveRefs(layoutRefs(doc.layout)) };
  };

  app.get('/layout', tryIt(layoutView));

  /** `{ pins?, home?, baseHash? }`. Without a base hash the last one to save wins. */
  app.put(
    '/layout',
    tryIt(async (c) => {
      const b = await c.req.json<{ pins?: Ref[]; home?: HomeColumn[]; baseHash?: string }>();
      const patch = { ...(b.pins && { pins: b.pins }), ...(b.home && { home: b.home }) };
      lib().saveLayout(patch, c.get('author'), b.baseHash, b.home ? 'arrange Home' : 'change what is pinned');
      return layoutView();
    }),
  );

  // ------------------------------------------------------------ tasks

  app.get('/tasks', tryIt(() => ({ tasks: lib().tasks() })));
  app.get('/tasks/deck', tryIt((c) => ({ tasks: lib().onDeck(Math.min(30, Number(c.req.query('limit')) || 6), new Date(), zone(ctx, c)) })));

  /** `{ text, due?, itemId? | day? }`. Without either it goes in today's note. */
  app.post(
    '/tasks',
    tryIt(async (c) => {
      const b = await c.req.json<{ text: string; due?: string; itemId?: string; day?: string }>();
      if (b.due && !isDue(b.due)) throw new Error('Give the date as YYYY-MM-DD or YYYY-MM');
      const item = lib().addTask(b.itemId ? { itemId: b.itemId } : { day: b.day ?? dayOf(new Date(), zone(ctx, c)) }, String(b.text ?? ''), b.due, c.get('author'));
      return { ok: true, itemId: item.id };
    }),
  );

  /** `{ itemId, line, text }` says which, `{ done?, newText?, due? }` what to change. */
  app.put(
    '/tasks',
    tryIt(async (c) => {
      const b = await c.req.json<{ itemId: string; line: number; text: string; done?: boolean; newText?: string; due?: string | null }>();
      if (b.due && !isDue(b.due)) throw new Error('Give the date as YYYY-MM-DD or YYYY-MM');
      lib().changeTask(b, { done: b.done, text: b.newText, due: b.due }, c.get('author'));
      return { ok: true };
    }),
  );

  // ------------------------------------------------------------ days

  app.get(
    '/days',
    tryIt((c) => {
      const { from = '', to = '' } = c.req.query();
      return { days: lib().days(from, to, zone(ctx, c)) };
    }),
  );

  app.get(
    '/days/:day',
    tryIt((c) => {
      const day = c.req.param('day')!;
      if (!isDay(day)) throw new Error('Give the day as YYYY-MM-DD');
      const view = lib().days(day, day, zone(ctx, c))[0] ?? { day, note: null, made: [], changed: [], due: [] };
      return { ...view, tasks: view.note ? lib().index.tasks({ itemId: view.note.id }).map((t): TaskView => ({ ...t, item: view.note! })) : [] };
    }),
  );

  /** The day's note, made if it isn't there yet. */
  app.post(
    '/days/:day',
    tryIt(async (c) => {
      const { body } = await c.req.json<{ body?: string }>().catch(() => ({ body: '' }));
      return itemDetail(ctx, lib().ensureDay(c.req.param('day')!, c.get('author'), body ?? ''));
    }),
  );

  // ------------------------------------------------------------ finds

  app.get(
    '/finds',
    tryIt((c) => {
      dailyFinds(lib(), new Date(), zone(ctx, c));
      return { finds: findViews(ctx) };
    }),
  );

  /** `{ status: 'kept' | 'dismissed' | 'new' }`. Keeping a `link` links the two items. */
  app.post(
    '/finds/:id',
    tryIt(async (c) => {
      const { status } = await c.req.json<{ status: Find['status'] }>();
      if (!['kept', 'dismissed', 'new'].includes(status)) throw new Error('status must be kept, dismissed or new');
      const find = lib().state.finds().find((f) => f.id === c.req.param('id'));
      if (!find) throw new NotFoundError('this find');
      if (status === 'kept' && find.type === 'link') {
        const [from, to] = lib().index.getSummaries(find.items);
        // A saved source keeps its own text, so the link goes in the owner's note when there is one.
        if (from && to) lib().linkItems(from.type === 'note' || to.type !== 'note' ? from.id : to.id, from.type === 'note' || to.type !== 'note' ? to.id : from.id, c.get('author'));
      }
      lib().state.setFindStatus(find.id, status);
      lib().emit('event', { kind: 'finds', origin: 'app' });
      return { ok: true };
    }),
  );

  // ------------------------------------------------------------ the search box

  const search = async (q: FindQuery, limit: number, tz?: string): Promise<SearchHit[]> => {
    const kinds = lib().kinds();
    const passes = (i: ItemSummary) => matchesFind(i, q, kinds, tz);
    if (!q.text) {
      const kind = q.kinds.length === 1 ? kindMatch(q.kinds[0], kinds, ITEM_TYPES) : undefined;
      const items = lib().index.list({ kind, tag: q.tags[0], status: q.status ?? ['inbox', 'library'], sort: 'updated', limit: 100_000 }).items.filter(passes);
      return items.slice(0, limit).map((item) => ({ item, score: 0, field: 'title', snippet: item.excerpt ?? '' }));
    }
    const opts = { status: q.status ?? ['inbox', 'library'], tag: q.tags[0], limit: hasFilters(q) ? 400 : limit * 2 };
    // Words first, so what is typed shows up as it is typed; meaning adds what words missed.
    const hits = lib().index.search(q.text, opts);
    if (ctx.ai && hits.length < limit) {
      const more = await ctx.ai.search(q.text, opts).catch(() => ({ hits: [] as SearchHit[] }));
      for (const h of more.hits) if (!hits.some((x) => x.item.id === h.item.id)) hits.push(h);
    }
    return hits.filter((h) => passes(h.item)).slice(0, limit);
  };

  /** The search box: words and filters (see find.ts in core). `query` is how it was read. */
  app.get(
    '/find',
    tryIt(async (c) => {
      const tz = zone(ctx, c);
      const limit = Math.min(100, Number(c.req.query('limit')) || 30);
      const query = parseFind(c.req.query('q') ?? '', lib().kinds(), dayOf(new Date(), tz));
      const only = c.req.query('kind');
      if (only) query.kinds = [only];
      if (!query.text && !hasFilters(query)) {
        // Nothing typed yet: what was opened last.
        const opens = [...lib().state.opens()].sort((a, b) => b[1].last.localeCompare(a[1].last)).map(([id]) => id);
        const recent = lib().index.getSummaries(opens.slice(0, limit * 2)).filter((i) => i.status !== 'archived');
        return { query, hits: recent.slice(0, limit).map((item) => ({ item, score: 0, field: 'title', snippet: item.excerpt ?? '' })) };
      }
      return { query, hits: await search(query, limit, tz) };
    }),
  );

  return app;
}

/** An item's name where its kind is already plain to see. */
export const shortName = (ctx: ServerContext, i: ItemSummary) => shortTitle(i.title, kindOf(i, ctx.lib.kinds()));
