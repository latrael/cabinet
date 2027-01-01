import { dayOf, daysBetween } from './days.ts';
import { DAY_KIND, groupField, kindOf, shortTitle } from './kinds.ts';
import type { Library } from './library.ts';
import type { ItemSummary } from './types.ts';

/**
 * Something found for the owner: two things that belong together (`link`), something to pick up
 * again (`next`), or a new idea. The owner keeps it or dismisses it. Dismissed ones never come back.
 */
export interface Find {
  id: string;
  type: FindType;
  text: string;
  /** Ids of the items it came from. */
  items: string[];
  /** `cabinet`, or `agent:<name>`. */
  by: string;
  created: string;
  status: 'new' | 'kept' | 'dismissed';
}
export const FIND_TYPES = ['link', 'next', 'idea'] as const;
export type FindType = (typeof FIND_TYPES)[number];

/** At most this many wait on Home at once. */
export const MAX_FINDS = 3;
/** A tag on more items than this is a subject, and says little about two of them. */
const MANY = 40;
/** An active project is worth a nudge after this many quiet days. */
const QUIET_DAYS = 10;

/** One find about the same things is the same find. Ideas are told apart by what they say. */
export function findKey(f: Pick<Find, 'type' | 'text' | 'items'>): string {
  return `${f.type}:${[...f.items].sort().join('+')}${f.type === 'idea' ? ':' + f.text.toLowerCase().replace(/\s+/g, ' ').trim() : ''}`;
}

type Draft = Pick<Find, 'type' | 'text' | 'items'>;

/**
 * What can be found without a language model: items that share unusual tags but don't link to each
 * other, and active projects that went quiet. Best first, no item twice.
 */
export function lookForFinds(lib: Library, now = new Date(), tz?: string): Draft[] {
  const kinds = lib.kinds();
  const items = lib.index.list({ status: ['inbox', 'library'], limit: 5000, sort: 'updated' }).items.filter((i) => kindOf(i, kinds).id !== DAY_KIND && !i.path.startsWith('notes/Templates/'));
  const name = (i: ItemSummary) => shortTitle(i.title, kindOf(i, kinds));
  const dull = new Set(kinds.flatMap((k) => [k.id, k.name, k.plural].map((w) => w.toLowerCase())));
  const uses = new Map<string, number>();
  const tagsOf = new Map(items.map((i) => [i.id, [...new Set(i.tags.map((t) => t.toLowerCase()))].filter((t) => !dull.has(t))]));
  for (const tags of tagsOf.values()) for (const t of tags) uses.set(t, (uses.get(t) ?? 0) + 1);
  const linked = new Set(lib.index.edges().flatMap((e) => [`${e.source}>${e.target}`, `${e.target}>${e.source}`]));

  // Only tags on a handful of items say that two of them belong together.
  const rare = (t: string) => uses.get(t)! >= 2 && uses.get(t)! <= Math.min(MANY, Math.max(6, items.length / 8));
  const withTag = new Map<string, ItemSummary[]>();
  for (const i of items) for (const t of tagsOf.get(i.id)!.filter(rare)) withTag.set(t, [...(withTag.get(t) ?? []), i]);
  const isMine = (i: ItemSummary) => i.type === 'note' || i.type === 'project';
  const pairs: Array<{ score: number; find: Draft }> = [];
  for (const a of items.filter(isMine)) {
    const common = new Map<ItemSummary, number>();
    const at = tagsOf.get(a.id)!.filter(rare);
    for (const t of at) for (const b of withTag.get(t)!) common.set(b, (common.get(b) ?? 0) + 1);
    for (const [b, n] of common) {
      if (n < 2 || a.id === b.id || (isMine(b) && a.id > b.id) || linked.has(`${a.id}>${b.id}`)) continue;
      const shared = tagsOf.get(b.id)!.filter((t) => at.includes(t));
      const score = shared.reduce((s, t) => s + Math.log(items.length / uses.get(t)!), 0) + (kindOf(a, kinds).id !== kindOf(b, kinds).id ? 1 : 0);
      const about = `${shared[0].replace(/-/g, ' ')} and ${shared[1].replace(/-/g, ' ')}`;
      pairs.push({ score, find: { type: 'link', items: [a.id, b.id], text: `“${name(a)}” and “${name(b)}” are both about ${about}, and nothing links them yet.` } });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const today = dayOf(now, tz);
  const quiet: Array<{ days: number; find: Draft }> = [];
  for (const i of items) {
    const group = groupField(kindOf(i, kinds));
    if (!group?.options?.length || i.fields?.[group.id] !== group.options[0].name) continue;
    const days = daysBetween(dayOf(i.updated, tz), today);
    if (days < QUIET_DAYS) continue;
    const next = typeof i.fields?.next === 'string' ? i.fields.next : lib.index.tasks({ itemId: i.id, done: false, limit: 1 })[0]?.text;
    if (!next) continue;
    quiet.push({ days, find: { type: 'next', items: [i.id], text: `“${name(i)}” has been quiet for ${days} days. Next up: ${next.replace(/[.\s]+$/, '')}.` } });
  }
  quiet.sort((a, b) => b.days - a.days);

  const order = [pairs[0]?.find, quiet[0]?.find, ...pairs.slice(1).map((p) => p.find), ...quiet.slice(1).map((q) => q.find)].filter((f): f is Draft => !!f);
  const used = new Set<string>();
  return order.filter((f) => !lib.state.hasFind(findKey(f)) && !f.items.some((id) => used.has(id)) && (f.items.forEach((id) => used.add(id)), true));
}

/** Once a day, top up what waits on Home. Returns what was added. */
export function dailyFinds(lib: Library, now = new Date(), tz?: string): Find[] {
  const today = dayOf(now, tz);
  if (lib.state.get('findsDay') === today) return [];
  lib.state.set('findsDay', today);
  const room = MAX_FINDS - lib.state.finds('new').length;
  return room > 0 ? lookForFinds(lib, now, tz).slice(0, room).map((f) => lib.state.addFind({ ...f, by: 'cabinet' })!) : [];
}
