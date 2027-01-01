// What a half-typed filter could become: the tags there are, the kinds, their stages, dates.
import { findChoices, plainWords, writeFilter, type FindQuery } from '@cabinet/core/find';
import { groupField, type Color, type Kind } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';

export interface Suggestion {
  /** What it puts in the field. */
  insert: string;
  label: string;
  /** How many there are of it. */
  count?: number;
  color: Color;
  icon: string;
  /** Shown as the tag it is. */
  tag?: string;
}

const WHEN = ['today', 'yesterday', 'this week', 'last week', 'this month', 'last month', 'this year', 'last year'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The colour and icon of what a filter says. */
export function lookOf(key: string, value: string, kinds: Kind[]): Pick<Suggestion, 'color' | 'icon'> {
  if (key === 'kind') {
    const kind = kinds.find((k) => k.id === value);
    return kind ? { color: kind.color, icon: kind.icon } : value === 'task' ? { color: 'red', icon: 'circle-check' } : { color: 'teal', icon: 'frame' };
  }
  const fields = key === 'stage' ? kinds.map(groupField) : kinds.flatMap((k) => k.fields).filter((f) => f.id === key);
  const option = fields.flatMap((f) => f?.options ?? []).find((o) => o.name.toLowerCase() === value.toLowerCase());
  return { color: option?.color ?? 'gray', icon: key === 'is' ? 'pin' : key === 'status' ? 'inbox' : 'circle' };
}

export interface SuggestFrom {
  kinds: Kind[];
  tags: ReadonlyArray<{ tag: string; count: number }>;
  /** For a field that points at other items: the ones it can point at. */
  items?: readonly ItemSummary[];
}

/** A few, the ones that start with what was typed first. None when it is finished already. */
export function suggest(q: FindQuery, { kinds, tags, items }: SuggestFrom, limit = 6): Suggestion[] {
  if (!q.typing) return [];
  const { key, value } = q.typing;
  const typed = plainWords(value);
  const pick = <T>(list: readonly T[], names: (x: T) => string[]): T[] => {
    const plain = list.map((x) => ({ x, names: names(x).map(plainWords) }));
    if (typed && plain.some((p) => p.names.includes(typed))) return [];
    const starts = plain.filter((p) => p.names.some((n) => n.startsWith(typed)));
    return [...starts, ...plain.filter((p) => !starts.includes(p) && p.names.some((n) => ` ${n}`.includes(` ${typed}`)))].slice(0, limit).map((p) => p.x);
  };

  if (key === 'tag') return pick(tags, (t) => [t.tag]).map(({ tag, count }) => ({ insert: writeFilter('tag', tag), label: tag, count, color: 'gray', icon: 'circle', tag }));
  const field = kinds.flatMap((k) => k.fields).find((f) => f.id === key);
  if (key === 'made' || key === 'changed' || field?.type === 'date') {
    return pick([...WHEN, ...MONTHS], (w) => [w]).map((w) => ({ insert: writeFilter(key, w), label: capital(w), color: 'pink', icon: 'calendar-days' }));
  }
  if (field?.type === 'items') return pick(items ?? [], (i) => [i.title, i.slug]).map((i) => ({ insert: writeFilter(key, i.slug), label: i.title, color: kinds.find((k) => k.id === field.kind)?.color ?? 'gray', icon: kinds.find((k) => k.id === field.kind)?.icon ?? 'circle' }));

  const choices = findChoices(field?.id ?? key, kinds) ?? [];
  return pick(choices, (c) => c.names).map((c) => ({ insert: writeFilter(key === 'no' || key === 'has' || key === 'is' ? key : c.key, c.value), label: capital(c.label), ...lookOf(c.key, c.value, kinds) }));
}
