import { Hono } from 'hono';
import { DAY_KIND, getSection, NotFoundError, type Item, type ItemSummary, type Status } from '@cabinet/core';
import { itemDetail, keywordRelated } from './app.ts';
import type { ServerContext, Vars } from './context.ts';

export interface TodayItem {
  item: ItemSummary;
  summary?: string;
  connections: Array<{ item: ItemSummary; reason?: string }>;
}

export interface PastItem {
  item: ItemSummary;
  summary?: string;
  because: { id: string; title: string };
  reason: string;
}

export interface TodayView {
  since: string | null;
  inboxCount: number;
  items: TodayItem[];
  past: PastItem[];
  sources: Record<string, number>;
  lastCapture: string | null;
  pending: number;
}

/** kv key in state.sqlite: when the owner last looked at Today. */
export const TODAY_SEEN_KEY = 'todaySeenAt';

const HIDDEN_TYPES = ['project', 'collection'];
/** Yesterday's note and a project you are working on are not things to come across again. */
const notPast = (s: ItemSummary) => s.kind === DAY_KIND || s.kind === 'project';
const PAST_MIN_AGE_MS = 14 * 24 * 60 * 60_000;

/** `- [[slug]]: reason` lines of an item's `## Related` section. */
export function relatedLines(body: string): Array<{ target: string; reason?: string }> {
  const section = getSection(body, 'Related');
  if (!section) return [];
  const out: Array<{ target: string; reason?: string }> = [];
  for (const line of section.split('\n')) {
    const m = /^\s*[-*]\s*\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]\s*(?:[:—–-]\s*(.*))?$/.exec(line);
    if (!m) continue;
    const reason = m[2]?.trim();
    out.push({ target: m[1].trim(), reason: reason || undefined });
  }
  return out;
}

function summaryOf(item: Item): string | undefined {
  const s = item.frontmatter.summary;
  return typeof s === 'string' && s.trim() ? s.trim() : undefined;
}

function connectionsOf(ctx: ServerContext, item: Item): TodayItem['connections'] {
  const out: TodayItem['connections'] = [];
  const seen = new Set<string>();
  for (const l of relatedLines(item.body)) {
    const id = ctx.lib.resolveLink(l.target);
    const s = id ? ctx.lib.index.getSummary(id) : undefined;
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push({ item: s, reason: l.reason });
  }
  return out;
}

function readSafe(ctx: ServerContext, id: string): Item | null {
  try {
    return ctx.lib.read(id);
  } catch {
    return null;
  }
}

/** The note on a `## Related` line between two items, in either direction. */
function relatedNote(ctx: ServerContext, a: Item, b: Item): string | undefined {
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const l of relatedLines(from.body)) {
      if (ctx.lib.resolveLink(l.target) === to.id && l.reason) return l.reason;
    }
  }
  return undefined;
}

/** "From your past": 1–2 older kept items related to what was captured lately. */
async function fromYourPast(ctx: ServerContext, recent: Item[]): Promise<PastItem[]> {
  const cutoff = Date.now() - PAST_MIN_AGE_MS;
  const exclude = recent.map((r) => r.id);
  const found = await Promise.all(
    recent.map(async (r) => {
      const text = [r.title, r.why ?? '', summaryOf(r) ?? '', r.tags.join(' '), r.body.slice(0, 1500)].join('\n');
      try {
        const hits = ctx.ai ? await ctx.ai.related(text, { excludeIds: exclude, limit: 8 }) : keywordRelated(ctx, text, exclude, 8);
        return hits.map((h) => ({ ...h, because: r }));
      } catch {
        return [];
      }
    }),
  );
  const candidates = found
    .flat()
    .filter((h) => h.item.status === 'library' && !HIDDEN_TYPES.includes(h.item.type) && !notPast(h.item) && Date.parse(h.item.created) < cutoff)
    .sort((a, b) => b.score - a.score);
  const out: PastItem[] = [];
  const used = new Set<string>();
  for (const c of candidates) {
    if (out.length >= 2) break;
    if (used.has(c.item.id)) continue;
    const item = readSafe(ctx, c.item.id);
    if (!item) continue;
    used.add(c.item.id);
    out.push({
      item: c.item,
      summary: summaryOf(item),
      because: { id: c.because.id, title: c.because.title },
      reason: relatedNote(ctx, c.because, item) ?? `same topic as ${c.because.title}`,
    });
  }
  return out;
}

export async function buildToday(ctx: ServerContext): Promise<TodayView> {
  const lib = ctx.lib;
  const inbox = lib.index.list({
    status: 'inbox',
    sort: 'created',
    order: 'desc',
    limit: 30,
    excludeTypes: HIDDEN_TYPES,
  });
  const items: TodayItem[] = [];
  const full: Item[] = [];
  const sources: Record<string, number> = {};
  for (const s of inbox.items) {
    const item = readSafe(ctx, s.id);
    if (!item) continue;
    full.push(item);
    items.push({
      item: s,
      summary: summaryOf(item),
      connections: connectionsOf(ctx, item),
    });
    const via = item.frontmatter.captured_via;
    if (typeof via === 'string' && via) sources[via] = (sources[via] ?? 0) + 1;
  }
  // The five newest captures: inbox first, topped up with the newest items still around.
  const recent = full.slice(0, 5);
  if (recent.length < 5) {
    const more = lib.index.list({
      status: ['inbox', 'library'],
      sort: 'created',
      order: 'desc',
      limit: 30,
      excludeTypes: HIDDEN_TYPES,
    }).items.filter((i) => i.kind !== DAY_KIND);
    for (const m of more) {
      if (recent.length >= 5) break;
      if (recent.some((r) => r.id === m.id)) continue;
      const item = readSafe(ctx, m.id);
      if (item) recent.push(item);
    }
  }
  const last = lib.index.list({
    sort: 'created',
    order: 'desc',
    limit: 1,
    excludeTypes: ['note', ...HIDDEN_TYPES],
  }).items[0];
  return {
    since: lib.state.get(TODAY_SEEN_KEY) ?? null,
    inboxCount: inbox.total,
    items,
    past: recent.length ? await fromYourPast(ctx, recent) : [],
    sources,
    lastCapture: last?.created ?? null,
    pending: ctx.jobs.pending,
  };
}

/** `GET /` and `POST /seen`; mount at `/api/today`. */
export function todayRoutes(ctx: ServerContext): Hono<Vars> {
  const app = new Hono<Vars>();
  app.get('/', async (c) => c.json(await buildToday(ctx)));
  app.post('/seen', (c) => {
    ctx.lib.state.set(TODAY_SEEN_KEY, new Date().toISOString());
    return c.json({ ok: true });
  });
  return app;
}

const STATUSES: Status[] = ['inbox', 'library', 'archived'];
const STATUS_VERB: Record<string, string> = {
  inbox: 'back to the inbox',
  library: 'keep',
  archived: 'archive',
};

/** `POST /:id/status` `{ status }` → item detail; mount at `/api/items`. Keep = library, Archive = archived. */
export function itemStatusRoutes(ctx: ServerContext): Hono<Vars> {
  const app = new Hono<Vars>();
  app.post('/:id/status', async (c) => {
    let body: { status?: unknown };
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const status = body.status as Status;
    if (!STATUSES.includes(status))
      return c.json(
        {
          error: 'bad_request',
          message: 'status must be inbox, library or archived',
        },
        400,
      );
    try {
      const cur = ctx.lib.find(c.req.param('id'));
      if (!cur) return c.json({ error: 'not_found', message: `No item ${c.req.param('id')}` }, 404);
      const item = cur.status === status ? cur : ctx.lib.update(cur.id, { frontmatter: { status } }, c.get('author'), `${STATUS_VERB[status]} “${cur.title}”`);
      return c.json(itemDetail(ctx, item));
    } catch (e) {
      if (e instanceof NotFoundError) return c.json({ error: 'not_found', message: e.message }, 404);
      return c.json(
        {
          error: 'bad_request',
          message: e instanceof Error ? e.message : String(e),
        },
        400,
      );
    }
  });
  return app;
}
