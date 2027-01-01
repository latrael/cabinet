// The search box's little language: words, `#tag`, `kind:idea`, `status:parked`, `made:dec-23`, `next:"call Sam"`.
// Pure module (no Node imports), shared with the web app.
import { addDays, dayOf, isDay, weekday } from './days.ts';
import { fieldList, groupField, kindOf, linkTarget, type Kind } from './kinds.ts';
import type { ItemSummary } from './types.ts';

export interface FindQuery {
  /** The words left over, for full-text search. */
  text: string;
  tags: string[];
  /** Kind ids, any of them. */
  kinds: string[];
  /** `inbox`, `library` or `archived`. */
  status?: string;
  /** Field → value, all of them. `stage` matches the field a kind is grouped by, whatever it is called. */
  fields: Record<string, string>;
  /** Made or changed between these days, both included. */
  made?: [from: string, to: string];
  changed?: [from: string, to: string];
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const pad = (n: number) => String(n).padStart(2, '0');
const lastOfMonth = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** "today", "yesterday", "this-week", "dec", "dec-23", "2026-12", "2026-12-23", "2026" → the days meant. Months without a year are the last ones. */
export function parseWhen(value: string, today: string): [string, string] | null {
  const v = value.trim().toLowerCase().replace(/[\s_/,]+/g, '-');
  if (v === 'today') return [today, today];
  if (v === 'yesterday') return [addDays(today, -1), addDays(today, -1)];
  if (v === 'this-week' || v === 'week') return [addDays(today, -weekday(today)), today];
  if (v === 'last-week') return [addDays(today, -weekday(today) - 7), addDays(today, -weekday(today) - 1)];
  if (v === 'this-month' || v === 'month') return [today.slice(0, 8) + '01', today];
  if (v === 'last-month') {
    const end = addDays(today.slice(0, 8) + '01', -1);
    return [end.slice(0, 8) + '01', end];
  }
  if (isDay(v)) return [v, v];
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return [`${v}-01`, lastOfMonth(v)];
  if (/^(19|20)\d{2}$/.test(v)) return [`${v}-01-01`, `${v}-12-31`];
  const m = /^([a-z]{3,9})(?:-(\d{1,2}))?(?:-(\d{4}))?$/.exec(v);
  const month = m ? MONTHS.findIndex((name) => name === m[1] || (m[1].length <= 4 && name.startsWith(m[1].slice(0, 3)) && (name.startsWith(m[1]) || m[1] === 'sept'))) : -1;
  if (!m || month < 0) return null;
  const at = (year: number): [string, string] | null => {
    const ym = `${year}-${pad(month + 1)}`;
    if (!m[2]) return [`${ym}-01`, lastOfMonth(ym)];
    const day = `${ym}-${pad(Number(m[2]))}`;
    return isDay(day) ? [day, day] : null;
  };
  if (m[3]) return at(Number(m[3]));
  const year = Number(today.slice(0, 4));
  const now = at(year);
  return now && now[0] > today ? at(year - 1) : now;
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/[\s_-]+/g, ' ') === b.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

/** Read what was typed. Something like `what: this` that isn't a filter stays part of the words. */
export function parseFind(input: string, kinds: Kind[], today: string): FindQuery {
  const q: FindQuery = { text: '', tags: [], kinds: [], fields: {} };
  const fieldIds = new Set(kinds.flatMap((k) => k.fields.map((f) => f.id)));
  const words: string[] = [];
  for (const m of input.matchAll(/([\p{L}_][\p{L}\p{N}_]*):(?:"([^"]*)"?|([^\s"]+))|#([\p{L}\p{N}_/-]+)|\S+/gu)) {
    const [raw, key, quoted, bare, tag] = m;
    const value = (quoted ?? bare ?? '').trim();
    const k = key?.toLowerCase();
    if (tag) q.tags.push(tag.toLowerCase());
    else if (!k || !value) words.push(raw);
    else if (k === 'kind' || k === 'is' || k === 'type') {
      const kind = kinds.find((x) => [x.id, x.name, x.plural].some((n) => same(n, value)));
      if (kind) q.kinds.push(kind.id);
      else if (k === 'is' && ['inbox', 'archived', 'library'].includes(value.toLowerCase())) q.status = value.toLowerCase();
      else words.push(raw);
    } else if (k === 'tag') q.tags.push(value.replace(/^#/, '').toLowerCase());
    else if (k === 'status' || k === 'stage') {
      if (['inbox', 'archived', 'library'].includes(value.toLowerCase())) q.status = value.toLowerCase();
      else q.fields.stage = value;
    } else if (k === 'made' || k === 'created' || k === 'on' || k === 'changed' || k === 'updated') {
      const when = parseWhen(value, today);
      if (!when) words.push(raw);
      else if (k === 'changed' || k === 'updated') q.changed = when;
      else q.made = when;
    } else if (fieldIds.has(k)) q.fields[k] = value;
    else words.push(raw);
  }
  q.text = words.join(' ');
  return q;
}

/** Whether anything narrows the search besides words. */
export function hasFilters(q: FindQuery): boolean {
  return !!(q.tags.length || q.kinds.length || q.status || q.made || q.changed || Object.keys(q.fields).length);
}

/** Whether an item passes everything in the query but its words. Archived items have to be asked for. */
export function matchesFind(item: ItemSummary, q: Omit<FindQuery, 'text'>, kinds: Kind[], tz?: string): boolean {
  const kind = kindOf(item, kinds);
  if (q.status ? item.status !== q.status : item.status === 'archived') return false;
  if (q.kinds.length && !q.kinds.includes(kind.id)) return false;
  const tags = item.tags.map((t) => t.toLowerCase());
  if (!q.tags.every((t) => tags.includes(t))) return false;
  const within = (iso: string, range?: [string, string]) => {
    if (!range) return true;
    const d = dayOf(iso, tz);
    return d >= range[0] && d <= range[1];
  };
  if (!within(item.created, q.made) || !within(item.updated, q.changed)) return false;
  return Object.entries(q.fields).every(([key, want]) => {
    const id = key === 'stage' ? (groupField(kind)?.id ?? 'stage') : key;
    return fieldList(item.fields?.[id]).some((v) => same(linkTarget(v) ?? v, want));
  });
}
