// What a list of a kind shows: filtered, sorted and in groups. Pure.
import { DAY_KIND, fieldList, groupField, KIND_VIEWS, linkTarget, parseProgress, shortTitle, type Color, type Kind, type KindField, type KindView } from '@cabinet/core/kinds';
import { isSourceType, type ItemSummary } from '@cabinet/core/types';

/** The filter for items the group field says nothing about. */
export const NONE = '-';

export interface Group {
  /** What the field says, or `NONE`. */
  name: string;
  label: string;
  color: Color;
  items: ItemSummary[];
}

/** What the field that groups a kind says about an item, spelled the way its options are. */
export function groupOf(item: ItemSummary, field: KindField): string {
  const value = fieldList(item.fields?.[field.id])[0]?.trim();
  if (!value) return NONE;
  return field.options?.find((o) => o.name.toLowerCase() === value.toLowerCase())?.name ?? value;
}

/** A group for each option, in their order, then for whatever else the field says, then for items where it says nothing. */
export function groupsOf(items: ItemSummary[], field: KindField): Group[] {
  const groups: Group[] = (field.options ?? []).map((o) => ({ name: o.name, label: o.name, color: o.color ?? 'gray', items: [] }));
  const none: Group = { name: NONE, label: `No ${field.label.toLowerCase()}`, color: 'gray', items: [] };
  const byName = new Map(groups.map((g) => [g.name, g]));
  for (const item of items) {
    const name = groupOf(item, field);
    let group = name === NONE ? none : byName.get(name);
    if (!group) {
      group = { name, label: name, color: 'gray', items: [] };
      byName.set(name, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return none.items.length ? [...groups, none] : groups;
}

export function viewOf(asked: string | undefined, kind: Kind): KindView {
  const view = [asked, kind.view].find((v): v is KindView => (KIND_VIEWS as readonly unknown[]).includes(v)) ?? 'cards';
  return view === 'board' && !groupField(kind) ? 'cards' : view;
}

// ------------------------------------------------------------ filters

/** Everything about an item that typing in the list's field looks through. */
function words(item: ItemSummary): string {
  const fields = Object.values(item.fields ?? {}).flatMap((v) => fieldList(v).map((s) => (linkTarget(s) ?? s).replace(/-/g, ' ')));
  return [item.title, item.site, item.url, item.excerpt, item.why, ...item.tags, ...fields].filter(Boolean).join('\n').toLowerCase();
}

/** All the words typed have to be in it. `#tag` only looks at tags. */
export function matches(item: ItemSummary, typed: string): boolean {
  const asked = typed.toLowerCase().split(/\s+/).filter((w) => w && w !== '#');
  if (!asked.length) return true;
  const text = words(item);
  return asked.every((w) => (w.startsWith('#') ? item.tags.some((t) => t.toLowerCase().startsWith(w.slice(1))) : text.includes(w)));
}

// ------------------------------------------------------------ sorting

export interface Sort {
  /** `updated`, `created`, `title` or a field. */
  key: string;
  /** The other way around than usual. */
  turned: boolean;
}

export interface SortKey {
  key: string;
  label: string;
  /** How it is usually sorted, and the other way around. */
  ways: [usual: string, turned: string];
}

const NEWEST: SortKey['ways'] = ['newest first', 'oldest first'];
const MOST: SortKey['ways'] = ['most first', 'least first'];

/** What a list can be sorted by. */
export function sortKeys(kind: Kind): SortKey[] {
  if (kind.id === DAY_KIND) {
    return [
      { key: 'title', label: 'Day', ways: NEWEST },
      { key: 'updated', label: 'Changed', ways: NEWEST },
    ];
  }
  const fields = kind.fields.flatMap((f): SortKey[] => (f.type === 'date' ? [{ key: f.id, label: f.label, ways: NEWEST }] : f.type === 'number' || f.type === 'progress' ? [{ key: f.id, label: f.label, ways: MOST }] : []));
  return [{ key: 'updated', label: 'Changed', ways: NEWEST }, { key: 'created', label: 'Made', ways: NEWEST }, { key: 'title', label: 'Name', ways: ['A to Z', 'Z to A'] }, ...fields];
}

/** `title`, or `-title` for the other way around. Anything else is the usual: last changed first, and days by their date. */
export function parseSort(sort: string | undefined, kind: Kind): Sort {
  const key = sort?.replace(/^-/, '') ?? '';
  const known = ['updated', 'created', 'title'].includes(key) || kind.fields.some((f) => f.id === key);
  return known ? { key, turned: sort!.startsWith('-') } : { key: sortKeys(kind)[0].key, turned: false };
}

/** What goes in the address, nothing when it is the usual. */
export function sortText(s: Sort, kind: Kind): string | undefined {
  return s.key === sortKeys(kind)[0].key && !s.turned ? undefined : (s.turned ? '-' : '') + s.key;
}

/** Dates and amounts start with the newest and the most, names and choices with the first. */
export function goesDown({ key, turned }: Sort, kind: Kind): boolean {
  const type = kind.fields.find((f) => f.id === key)?.type ?? '';
  const down = key === 'updated' || key === 'created' || (key === 'title' ? kind.id === DAY_KIND : ['date', 'number', 'progress'].includes(type));
  return down !== turned;
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Items where the field says nothing come last, whichever way it is sorted. */
export function sortItems(items: ItemSummary[], kind: Kind, sort: Sort): ItemSummary[] {
  const field = kind.fields.find((f) => f.id === sort.key);
  const value = (i: ItemSummary): string | number | undefined => {
    if (sort.key === 'title') return kind.id === DAY_KIND ? i.slug : shortTitle(i.title, kind);
    if (sort.key === 'updated' || sort.key === 'created') return i[sort.key];
    const raw = i.fields?.[sort.key];
    if (field?.type === 'number') return raw === undefined || raw === '' || Number.isNaN(Number(raw)) ? undefined : Number(raw);
    if (field?.type === 'progress') {
      const p = parseProgress(raw);
      return p ? p[0] / p[1] : undefined;
    }
    const first = fieldList(raw)[0];
    if (field?.type !== 'select' || first === undefined) return first;
    const at = field.options?.findIndex((o) => o.name.toLowerCase() === first.toLowerCase()) ?? -1;
    return at < 0 ? (field.options?.length ?? 0) : at;
  };
  const way = goesDown(sort, kind) ? -1 : 1;
  return items
    .map((item) => ({ item, v: value(item) }))
    .sort((a, b) => {
      if (a.v === undefined || b.v === undefined) return (a.v === undefined ? 1 : 0) - (b.v === undefined ? 1 : 0);
      return way * (typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : names.compare(String(a.v), String(b.v)));
    })
    .map((x) => x.item);
}

// ------------------------------------------------------------ table

export type Column = { key: string; label: string } & ({ is: 'field'; field: KindField } | { is: 'type' | 'from' | 'lines' | 'tags' | 'updated' });

/** A table's columns after the name. A field nobody filled in has none, except a choice: that can be made right there. */
export function columnsOf(kind: Kind, items: ItemSummary[]): Column[] {
  const has = (f: KindField) => items.some((i) => fieldList(i.fields?.[f.id]).length);
  const fields = kind.fields.filter((f) => f.type === 'select' || has(f));
  const out: Column[] = fields.map((field) => ({ key: field.id, label: field.label, is: 'field', field }));
  if (items.some((i) => isSourceType(i.type))) out.unshift({ key: 'type', label: 'Type', is: 'type' });
  if (items.some((i) => i.site || i.url)) out.push({ key: 'from', label: 'From', is: 'from' });
  if (!kind.fields.length) out.push({ key: 'lines', label: 'First lines', is: 'lines' });
  if (items.some((i) => i.tags.length)) out.push({ key: 'tags', label: 'Tags', is: 'tags' });
  out.push({ key: 'updated', label: 'Changed', is: 'updated' });
  return out;
}

// ------------------------------------------------------------ words

/** "a project", "an idea". */
export const aName = (kind: Pick<Kind, 'name'>) => `${/^[aeiou]/i.test(kind.name) ? 'an' : 'a'} ${kind.name.toLowerCase()}`;

/** Whether new ones are written here. What is read is saved from somewhere, and days come by themselves. */
export const isWritten = (kind: Kind) => kind.id !== DAY_KIND && (!!kind.folder || !kind.types?.length || kind.types.includes('note'));
