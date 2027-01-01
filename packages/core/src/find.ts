// The search box's little language, and how well something answers it. Words and filters go together:
// `lamp #making kind:idea status:parked made:dec-23 people:mina has:tasks "warm light" -vinyl`.
// Pure module (no Node imports), shared with the web app.
import { addDays, dayRange, dayTitle, isDay, weekday } from './days.ts';
import { toPlainText } from './format.ts';
import { fieldList, groupField, kindOf, linkTarget, toKey, type Kind, type KindField } from './kinds.ts';
import { folderOfPath } from './notes.ts';
import type { ItemSummary, ItemType } from './types.ts';

/** Something that narrows a search besides words. */
export interface FindFilter {
  /** `tag`, `kind`, `type`, `status`, `stage`, `made`, `changed`, `has`, `is`, `folder`, `site`, or a field's id. `stage` is the field a kind is grouped by. */
  key: string;
  /** What it has to be: a tag, a kind's id, one of a field's choices. */
  value: string;
  /** For dates: between these days, both included. */
  days?: [from: string, to: string];
  /** Everything but: `-#vinyl`, `no:tags`. */
  not?: boolean;
  /** Not one of the field's choices, so the start of one is enough. */
  starts?: boolean;
  /** The way it is shown: Parked, Made this week, No tags. */
  label: string;
  /** Where it was typed. */
  at: [from: number, to: number];
}

export interface FindQuery {
  /** What was typed. */
  input: string;
  /** It without the filters. */
  text: string;
  /** The words one by one. Words in quotes stay together. */
  words: string[];
  /** `-word`: not with this one. */
  without: string[];
  filters: FindFilter[];
  /** The filter at the very end, which may not be finished: `status:pa`. */
  typing?: { key: string; value: string; at: [from: number, to: number] };
}

// ------------------------------------------------------------ comparing text

/** Small letters and numbers without accents, one space between words: what everything is compared by. */
export const plainWords = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const same = (a: string, b: string) => plainWords(a) === plainWords(b);
const startsLike = (a: string, b: string) => plainWords(a).startsWith(plainWords(b));

// ------------------------------------------------------------ days, the way people say them

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const EVER: [string, string] = ['1000-01-01', '9999-12-30'];

const pad = (n: number | string) => String(n).padStart(2, '0');
const lastOfMonth = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * "today", "friday", "this-week", "dec", "dec-23", "23 dec", "2026-12", "2026-12-23", "2026" → the days meant.
 * Months and weekdays are the last ones there were. "dec-1..dec-7", "2025.." and "..may" are stretches of days.
 */
export function parseWhen(value: string, today: string): [from: string, to: string] | null {
  if (value.includes('..')) {
    const [a, b] = value.split('..');
    const from = a.trim() ? parseWhen(a, today) : EVER;
    const to = b.trim() ? parseWhen(b, today) : EVER;
    return from && to && (a.trim() || b.trim()) && from[0] <= to[1] ? [from[0], to[1]] : null;
  }
  const v = value.trim().toLowerCase().replace(/[\s_/,]+/g, '-');
  const thisMonth = today.slice(0, 8) + '01';
  const monday = addDays(today, -weekday(today));
  const year = Number(today.slice(0, 4));
  switch (v) {
    case 'today':
      return [today, today];
    case 'yesterday':
      return [addDays(today, -1), addDays(today, -1)];
    case 'tomorrow':
      return [addDays(today, 1), addDays(today, 1)];
    case 'this-week':
    case 'week':
      return [monday, today];
    case 'last-week':
      return [addDays(monday, -7), addDays(monday, -1)];
    case 'this-month':
    case 'month':
      return [thisMonth, today];
    case 'last-month': {
      const end = addDays(thisMonth, -1);
      return [end.slice(0, 8) + '01', end];
    }
    case 'this-year':
      return [`${year}-01-01`, today];
    case 'last-year':
      return [`${year - 1}-01-01`, `${year - 1}-12-31`];
  }
  const wd = WEEKDAYS.indexOf(v);
  if (wd >= 0) {
    const day = addDays(today, -((weekday(today) - wd + 7) % 7));
    return [day, day];
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return isDay(v) ? [v, v] : null;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return [`${v}-01`, lastOfMonth(v)];
  if (/^(19|20)\d{2}$/.test(v)) return [`${v}-01-01`, `${v}-12-31`];
  const m = /^([a-z]{3,9})(?:-(\d{1,2})(?:st|nd|rd|th)?)?(?:-(\d{4}))?$/.exec(v.replace(/^(\d{1,2})(?:st|nd|rd|th)?-([a-z]+)/, '$2-$1'));
  const month = m ? MONTHS.findIndex((name) => name === m[1] || (m[1].length === 3 && name.startsWith(m[1])) || (m[1] === 'sept' && name === 'september')) : -1;
  if (!m || month < 0) return null;
  const at = (y: number): [string, string] | null => {
    const ym = `${y}-${pad(month + 1)}`;
    if (!m[2]) return [`${ym}-01`, lastOfMonth(ym)];
    const day = `${ym}-${pad(m[2])}`;
    return isDay(day) ? [day, day] : null;
  };
  if (m[3]) return at(Number(m[3]));
  const now = at(year);
  return now && now[0] > today ? at(year - 1) : now;
}

/** Days in words: "on December 23", "in December", "this week", "since Dec 1". The year only when it is another one. */
function sayDays(typed: string, [from, to]: [string, string], today: string): string {
  const said = plainWords(typed);
  if (/^(today|yesterday|tomorrow|(this|last) (week|month|year))$/.test(said)) return said;
  const long = (day: string) => dayTitle(day).replace(`, ${today.slice(0, 4)}`, '');
  const short = (day: string) => long(day).replace(/^([A-Z][a-z]{2})[a-z]*/, '$1');
  if (from === to) return `on ${long(from)}`;
  if (from === EVER[0]) return `up to ${short(to)}`;
  if (to === EVER[1]) return `since ${short(from)}`;
  if (from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31`) return `in ${from.slice(0, 4)}`;
  if (from.endsWith('-01') && to === lastOfMonth(from)) return `in ${long(from).replace(/ 1(?=,|$)/, '')}`;
  return `from ${short(from)} to ${short(to)}`;
}

// ------------------------------------------------------------ what filters can say

/** One thing a filter can be set to. */
export interface FindChoice {
  key: string;
  value: string;
  /** All it can be called. */
  names: string[];
  label: string;
}

const TYPES: Array<[type: ItemType, one: string, many: string]> = [
  ['article', 'Article', 'Articles'],
  ['link', 'Link', 'Links'],
  ['quote', 'Quote', 'Quotes'],
  ['text', 'Text', 'Texts'],
  ['video', 'Video', 'Videos'],
  ['image', 'Picture', 'Pictures'],
  ['pdf', 'PDF', 'PDFs'],
  ['audio', 'Recording', 'Recordings'],
];
const STATUS: Array<[status: string, label: string]> = [
  ['inbox', 'In the inbox'],
  ['library', 'In the library'],
  ['archived', 'Archived'],
];
/** Not kinds, but they are asked for the same way. */
const ALMOST_KINDS = [
  { id: 'canvas', name: 'Canvas', plural: 'Canvases' },
  { id: 'task', name: 'Task', plural: 'Tasks' },
];

type Test = (item: ItemSummary, kind: Kind) => boolean;
const stageOf = (i: ItemSummary, kind: Kind) => fieldList(i.fields?.[groupField(kind)?.id ?? 'stage']);
/** What something can have, besides the fields of its kind. */
const HAS: Array<[value: string, names: string[], test: Test]> = [
  ['tasks', ['tasks'], (i) => !!i.tasks?.open],
  ['tags', ['tags'], (i) => i.tags.length > 0],
  ['picture', ['picture', 'cover', 'image'], (i) => !!i.cover || i.type === 'image'],
  ['link', ['link', 'url'], (i) => !!i.url || fieldList(i.fields?.link).length > 0],
  ['file', ['file', 'attachment'], (i) => !!i.attachment],
  ['status', ['status', 'stage'], (i, k) => stageOf(i, k).length > 0],
];

/** What is typed before the colon, by what it means. */
const KEYS: Record<string, string> = {
  ...{ kind: 'kind', type: 'kind', is: 'is', tag: 'tag', tags: 'tag', status: 'status', stage: 'status', has: 'has', no: 'no' },
  ...{ made: 'made', created: 'made', on: 'made', changed: 'changed', updated: 'changed', edited: 'changed', folder: 'folder', in: 'folder', site: 'site' },
};

/** Fields by what can be typed for them: their id, or what they are called. */
function fieldsByKey(kinds: Kind[]): Map<string, KindField> {
  const out = new Map<string, KindField>();
  const all = kinds.flatMap((k) => k.fields);
  for (const f of all) if (!out.has(f.id)) out.set(f.id, f);
  for (const f of all) if (!out.has(toKey(f.label)) && !KEYS[toKey(f.label)]) out.set(toKey(f.label), f);
  return out;
}

const unique = (list: FindChoice[]) => list.filter((c, i) => list.findIndex((x) => x.key === c.key && same(x.value, c.value)) === i);

/** Everything a filter can be set to, or null when that is open: a tag, a date, the words of a text field. */
export function findChoices(key: string, kinds: Kind[]): FindChoice[] | null {
  const ofKind = () => [
    ...[...kinds, ...ALMOST_KINDS.filter((a) => !kinds.some((k) => k.id === a.id))].map((k): FindChoice => ({ key: 'kind', value: k.id, names: [k.id, k.name, k.plural], label: k.plural })),
    ...TYPES.filter(([type, one]) => !kinds.some((k) => k.id === type || same(k.name, one))).map(([type, one, many]): FindChoice => ({ key: 'type', value: type, names: [type, one, many], label: many })),
  ];
  const ofStage = () => unique(kinds.flatMap((k) => groupField(k)?.options ?? []).map((o) => ({ key: 'stage', value: o.name, names: [o.name], label: o.name })));
  const ofStatus = () => STATUS.map(([value, label]): FindChoice => ({ key: 'status', value, names: [value], label }));
  switch (key) {
    case 'kind':
      return ofKind();
    case 'status':
      return [...ofStage(), ...ofStatus()];
    case 'is':
      return [{ key: 'is', value: 'pinned', names: ['pinned'], label: 'Pinned' }, ...ofStage(), ...ofStatus(), ...ofKind()];
    case 'has':
    case 'no':
      return [
        ...HAS.map(([value, names]): FindChoice => ({ key: 'has', value, names, label: value })),
        ...kinds
          .flatMap((k) => k.fields)
          .filter((f, i, all) => all.findIndex((x) => x.id === f.id) === i && !HAS.some(([, names]) => names.includes(f.id)))
          .map((f): FindChoice => ({ key: 'has', value: f.id, names: [f.id, f.label], label: f.label.toLowerCase() })),
      ];
    default: {
      const select = kinds.flatMap((k) => k.fields).filter((f) => f.id === key && f.type === 'select');
      return select.length ? unique(select.flatMap((f) => f.options ?? []).map((o) => ({ key, value: o.name, names: [o.name], label: o.name }))) : null;
    }
  }
}

/** The choice that is meant: called exactly that, or the only one that starts so. `null` when it could be several, `undefined` when none fits. */
function choose(choices: FindChoice[], typed: string, sure: boolean): FindChoice | null | undefined {
  const exact = choices.find((c) => c.names.some((n) => same(n, typed)));
  if (exact) return exact;
  const starts = plainWords(typed) ? choices.filter((c) => c.names.some((n) => startsLike(n, typed))) : [];
  return starts.length > 1 && !sure ? null : starts[0];
}

/** `status` and `In progress` → `status:in-progress`. Reads back as the same thing. */
export function writeFilter(key: string, value: string): string {
  if (key === 'tag') return `#${value}`;
  const plain = /^[\p{L}\p{N} _./-]+$/u.test(value);
  return `${key === 'stage' ? 'status' : key}:${plain ? value.trim().replace(/ +/g, '-').toLowerCase() : `"${value.replace(/"/g, '')}"`}`;
}

// ------------------------------------------------------------ reading what was typed

const TOKEN = /(-?)(?:([\p{L}_][\p{L}\p{N}_]*):(?:"([^"]*)"?|([^\s"]*))|#([\p{L}\p{N}_/-]*)|"([^"]*)"?)|\S+/gu;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** What `key:value` says, or null when it says nothing (yet). `listed`: it is one of a few, so there is no doubt. */
function readFilter(key: string, value: string, more: boolean, kinds: Kind[], fields: Map<string, KindField>, today: string): (Omit<FindFilter, 'at' | 'not'> & { listed?: boolean }) | null {
  const field = fields.get(key);
  if (field?.type === 'date' || (!field && (key === 'made' || key === 'changed'))) {
    const days = parseWhen(value, today);
    return days && { key: field?.id ?? key, value, days, label: `${field?.label ?? (key === 'made' ? 'Made' : 'Changed')} ${sayDays(value, days, today)}`, listed: true };
  }
  if (field && field.type !== 'select') return { key: field.id, value, label: `${field.label}: ${value}` };
  if (key === 'tag') return { key, value: value.replace(/^#/, '').toLowerCase(), label: `#${value.replace(/^#/, '')}` };
  if (key === 'folder') return { key, value, label: `In ${value}` };
  if (key === 'site') return { key, value, label: `From ${value}` };
  const c = choose(findChoices(field?.id ?? key, kinds) ?? [], value, !more);
  if (c) return { key: c.key, value: c.value, label: c.label, listed: true };
  // The owner may have written a status that isn't in the list.
  return c === undefined && (field || key === 'status') ? { key: field?.id ?? 'stage', value, label: value, starts: true } : null;
}

/**
 * Read what was typed. Something like `what: this` that isn't a filter stays part of the words, and one that is
 * only half typed at the end counts for nothing yet.
 */
export function parseFind(input: string, kinds: Kind[], today: string): FindQuery {
  const q: FindQuery = { input, text: '', words: [], without: [], filters: [] };
  const fields = fieldsByKey(kinds);
  const texts: string[] = [];
  const tokens = [...input.matchAll(TOKEN)];
  for (let i = 0; i < tokens.length; i++) {
    const [raw, minus, key, quoted, bare, tag, phrase] = tokens[i];
    const at: [number, number] = [tokens[i].index, tokens[i].index + raw.length];
    const typed = key?.toLowerCase();
    const means = tag !== undefined ? 'tag' : typed && (typed !== 'stage' && fields.has(typed) ? typed : KEYS[typed]);
    if (means) {
      let value = (tag ?? quoted ?? bare ?? '').trim();
      // `status: parked`, when that is a status.
      const next = value || tag !== undefined ? undefined : tokens[i + 1];
      if (next && readFilter(means, next[0], true, kinds, fields, today)?.listed) {
        value = next[0];
        at[1] = next.index + value.length;
        i++;
      }
      const open = at[1] === input.length;
      if (open) q.typing = { key: means, value, at };
      const f = value ? readFilter(means, value, open, kinds, fields, today) : null;
      if (f) {
        const { listed: _, ...rest } = f;
        const not = (means === 'no') !== !!minus;
        const label = f.key === 'has' ? `${not ? 'No' : 'Has'} ${f.label}` : not ? `Not ${lowerFirst(f.label)}` : f.label;
        q.filters.push({ ...rest, ...(not && { not }), label, at });
        continue;
      }
      if (open || tag !== undefined || (!value && i === tokens.length - 1)) continue;
    }
    if (phrase !== undefined) {
      if (!plainWords(phrase)) continue;
      if (minus) q.without.push(phrase.trim());
      else {
        texts.push(raw);
        q.words.push(phrase.trim());
      }
    } else if (/^-\p{L}/u.test(raw)) q.without.push(raw.slice(1));
    else {
      texts.push(raw);
      if (plainWords(raw)) q.words.push(raw);
    }
  }
  q.text = texts.join(' ');
  return q;
}

/** Whether anything narrows the search besides words. */
export const hasFilters = (q: Pick<FindQuery, 'filters'>): boolean => q.filters.length > 0;

// ------------------------------------------------------------ whether an item passes

/** What the filters can't tell from the item itself. */
export interface FindWorld {
  tz?: string;
  /** Every tag there is, in small letters. One nobody uses finds the ones it is the start of. */
  tags?: ReadonlySet<string>;
  /** The ids of what is pinned. */
  pinned?: ReadonlySet<string>;
}

function filterTest(f: FindFilter, kinds: Kind[], world: FindWorld): Test {
  const want = plainWords(f.value);
  const chosen = (v: string) => plainWords(v) === want || (!!f.starts && plainWords(v).startsWith(want));
  const mentions = (text: string) => ` ${plainWords(text)}`.includes(` ${want}`);
  switch (f.key) {
    case 'tag': {
      const whole = !world.tags || world.tags.has(f.value);
      return (i) => i.tags.some((t) => (whole ? t.toLowerCase() === f.value : t.toLowerCase().startsWith(f.value)));
    }
    case 'kind':
      return (_, k) => k.id === f.value;
    case 'type':
      return (i) => i.type === f.value;
    case 'status':
      return (i) => i.status === f.value;
    case 'stage':
      return (i, k) => stageOf(i, k).some(chosen);
    case 'has':
      return HAS.find(([value]) => value === f.value)?.[2] ?? ((i) => fieldList(i.fields?.[f.value]).length > 0);
    case 'is':
      return (i) => !!world.pinned?.has(i.id);
    case 'folder':
      return (i) => mentions(folderOfPath(i.path));
    case 'site':
      return (i) => mentions(i.site ?? '') || mentions(i.url ?? '');
  }
  const select = kinds.some((k) => k.fields.some((x) => x.id === f.key && x.type === 'select'));
  const known = kinds.some((k) => k.fields.some((x) => x.id === f.key));
  if (f.days && !known) {
    const [from, to] = dayRange(...f.days, world.tz).map((s) => Date.parse(s));
    return (i) => {
      const t = Date.parse(f.key === 'made' ? i.created : i.updated);
      return t >= from && t < to;
    };
  }
  return (i) =>
    fieldList(i.fields?.[f.key]).some((v) => {
      if (f.days) return v.slice(0, 10) >= f.days[0] && v.slice(0, 10) <= f.days[1];
      return select ? chosen(v) : mentions(linkTarget(v) ?? v);
    });
}

/** Of these every one has to be true. Of the rest one is enough: nothing is two kinds at once. */
const EACH = new Set(['tag', 'has', 'is']);

/** A test for everything in a search but its words. Archived items have to be asked for. */
export function findTest(q: Pick<FindQuery, 'filters'>, kinds: Kind[], world: FindWorld = {}): (item: ItemSummary) => boolean {
  const each: Test[] = [];
  const any: Record<string, Test[]> = {};
  for (const f of q.filters) {
    const test = filterTest(f, kinds, world);
    if (f.not) each.push((i, k) => !test(i, k));
    else if (EACH.has(f.key)) each.push(test);
    // A type is one more kind of thing.
    else (any[f.key === 'type' ? 'kind' : f.key] ??= []).push(test);
  }
  const archived = q.filters.some((f) => f.key === 'status' && !f.not);
  const groups = Object.values(any);
  return (item) => {
    if (!archived && item.status === 'archived') return false;
    const kind = kindOf(item, kinds);
    return each.every((t) => t(item, kind)) && groups.every((g) => g.some((t) => t(item, kind)));
  };
}

/** Whether an item passes everything in the query but its words. */
export const matchesFind = (item: ItemSummary, q: Pick<FindQuery, 'filters'>, kinds: Kind[], world?: FindWorld): boolean => findTest(q, kinds, world)(item);

// ------------------------------------------------------------ how well it answers

const SMALL_WORDS = new Set('a an and are as at be but by can do does for from how i if in into is it its me my of on or our so than that the their then there these they this to was we what when where which who why will with you your about have has had not'.split(' '));

/** The words that say something, as `plainWords`. Small ones only count when there is nothing else. */
export function tellingWords(words: readonly string[]): string[] {
  const all = words.map(plainWords).filter(Boolean);
  const telling = all.filter((w) => !SMALL_WORDS.has(w));
  return telling.length ? telling : all;
}

/**
 * How well a title answers, from 0 to 100: it is what was typed, it starts with it, it has all the words, or it has
 * them inside other words. Both as `plainWords`.
 */
export function titleScore(title: string, words: readonly string[]): number {
  if (!words.length) return 0;
  const t = ` ${title}`;
  const phrase = ` ${words.join(' ')}`;
  if (t === phrase) return 100;
  if (t.startsWith(phrase)) return 90;
  if (words.every((w) => t.includes(` ${w}`))) return t.startsWith(` ${words[0]}`) ? 80 : t.includes(phrase) ? 75 : 70;
  return words.every((w) => (w.length > 2 ? title.includes(w) : t.includes(` ${w}`))) ? 50 : 0;
}

/** Up to 4 more for something changed lately: enough to settle a tie, not to pass a better title. */
export const recentLift = (updated: string, now: number): number => 4 * Math.exp(-Math.max(0, now - Date.parse(updated)) / (30 * 86_400_000)) || 0;

/** Whether two words differ by one letter: one more, one less, another one, or two the other way round. */
export function oneLetterOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/** What a mistyped word could be, out of `known` (word → how often it is used), the most used first. `half`: the end may still be missing. */
export function likelyWords(typed: string, known: ReadonlyMap<string, number>, half = false): string[] {
  if (typed.length < 4) return [];
  const n = typed.length;
  const fits = (w: string) => oneLetterOff(typed, w) || (half && w.length > n + 1 && [n - 1, n, n + 1].some((k) => oneLetterOff(typed, w.slice(0, k))));
  return [...known]
    .filter(([w]) => fits(w))
    .sort((a, b) => b[1] - a[1])
    .map(([w]) => w);
}

// ------------------------------------------------------------ showing where it is

const ENDING = /^(?:|e|s|es|ed|er|ers|ing|ings|y|ies|ied|ly)$/;
/** Whether a word is another form of the one typed: lamp and lamps, baked and baking. */
function otherForm(word: string, typed: string): boolean {
  const stem = typed.replace(/(?:ings?|ies|ied|(?<!e)ed|es|s)$/, '');
  if (stem === typed || stem.length < 3 || !/[aeiouy]/.test(stem) || !word.startsWith(stem)) return false;
  const rest = word.slice(stem.length);
  return ENDING.test(rest) || (rest[0] === stem.at(-1) && ENDING.test(rest.slice(1)));
}

/**
 * Where the words are in a text, as `[from, to]`. In a title (`inside`) also in the middle of other words, the way
 * titles are searched.
 */
export function findMarks(text: string, words: readonly string[], inside = false): Array<[from: number, to: number]> {
  const want = [...new Set(words.flatMap((w) => plainWords(w).split(' ')))].filter((w) => w && (inside || w.length > 1)).sort((a, b) => b.length - a.length);
  const out: Array<[number, number]> = [];
  if (!want.length) return out;
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const t = plainWords(m[0]);
    for (const w of want) {
      const i = t.startsWith(w) ? 0 : inside && w.length > 2 ? t.indexOf(w) : -1;
      // Where accents are letters of their own the places don't line up: then it is the whole word.
      if (i >= 0 && t.length === m[0].length) out.push([m.index + i, m.index + i + w.length]);
      else if (i >= 0 || otherForm(t, w)) out.push([m.index, m.index + m[0].length]);
      else continue;
      break;
    }
  }
  return out;
}

/** A piece of a note as plain text: links by what they lead to, and without the marks of callouts, boxes and due dates. */
export function plainLine(md: string, titleOf: (slug: string) => string | undefined = () => undefined): string {
  return toPlainText(
    md
      .replace(/(?<!!)\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, (raw, slug: string) => titleOf(slug.trim()) ?? raw)
      .replace(/^[ \t]*(?:>[ \t]?)+/gm, '')
      .replace(/^[ \t]*\[![^\]\n]*\][+-]?[ \t]*/gm, '')
      .replace(/[ \t]+due:\d{4}-\d{2}(?:-\d{2})?(?![\d-])/g, ''),
  );
}

/** One line of a text, around the place that has the most of the words, or its start when it has none. */
export function contextOf(text: string, words: readonly string[], length = 160): string {
  const marks = findMarks(text, words);
  let best = marks[0];
  let most = 0;
  for (const [i, mark] of marks.entries()) {
    const near = new Set<string>();
    for (let j = i; j < marks.length && marks[j][0] < mark[0] + length - 50; j++) near.add(plainWords(text.slice(...marks[j])));
    if (near.size > most) {
      most = near.size;
      best = mark;
    }
  }
  let from = Math.max(0, (best?.[0] ?? 0) - 32);
  if (from) from = Math.min(text.indexOf(' ', from) + 1 || from, best[0]);
  const cut = text.slice(from, from + length);
  const end = from + length < text.length ? cut.slice(0, Math.max(cut.lastIndexOf(' '), length / 2)) + '…' : cut;
  return (from ? '…' : '') + end;
}

// ------------------------------------------------------------ saying it in words

const both = (list: string[], word = 'and') => (list.length > 1 ? `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)}` : (list[0] ?? ''));
/** What there are words for, and for everything but. */
const SAYS = new Set(['kind', 'type', 'tag', 'stage', 'status', 'made', 'changed', 'has', 'is', 'folder']);
const SAYS_NOT = new Set(['tag', 'stage', 'has']);

/** A search in words: "Ideas that are parked", "Everything tagged baking, made this week". What was typed when that would be a mouthful. */
export function sayFind(q: FindQuery): string {
  const said = q.filters.every((f) => (f.not ? SAYS_NOT : SAYS).has(f.key));
  if (!said || !q.filters.length || q.filters.length > 4 || q.without.length || q.words.length > 4) return q.input.trim();
  const of = (key: string, not = false) => q.filters.filter((f) => f.key === key && !!f.not === not);
  const small = (list: FindFilter[]) => list.map((f) => lowerFirst(f.label));
  const what = [...of('kind'), ...of('type')].map((f, i) => (i && f.key === 'kind' ? lowerFirst(f.label) : f.label));
  const is = [both(small(of('stage')), 'or'), ...small(of('stage', true)), ...small(of('status')), ...small(of('is'))].filter(Boolean);
  const tags = (not: boolean) => of('tag', not).map((f) => f.value);
  const [first, ...rest] = [
    is.length ? `that are ${both(is)}` : '',
    tags(false).length ? `tagged ${both(tags(false))}` : '',
    tags(true).length ? `not tagged ${both(tags(true), 'or')}` : '',
    ...small([...of('made'), ...of('changed')]),
    ...[...of('has'), ...of('has', true)].map((f) => f.label.replace(/^(Has|No) /, f.not ? 'without ' : 'with ')),
    ...small(of('folder')),
    q.words.length ? `with “${q.words.join(' ')}”` : '',
  ].filter(Boolean);
  return [`${both(what) || 'Everything'} ${first ?? ''}`.trim(), ...rest].join(', ');
}
