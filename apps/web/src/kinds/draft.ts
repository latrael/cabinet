// A kind while it is being edited: what is on screen, what is wrong with it, and the kinds to save. Pure.
import { COLORS, FIXED_KINDS, RESERVED_KEYS, toKey, type Color, type FieldType, type Kind, type KindField } from '@cabinet/core/kinds';
import { parseFind, writeFilter } from '@cabinet/core/find';
import { cleanFolderPath } from '@cabinet/core/notes';
import type { Op } from '../home/ops.ts';

export interface DraftOption {
  key: number;
  name: string;
  color: Color;
  /** What it was called before, to carry a new name over to the items that say it. */
  was?: string;
}

export interface DraftField {
  key: number;
  /** The frontmatter key. A field keeps it whatever it is called later; a new one gets it from its name. */
  id?: string;
  label: string;
  type: FieldType;
  options: DraftOption[];
  /** For `items`: only this kind. */
  kind?: string;
}

export interface Draft {
  /** Missing for a new one. */
  id?: string;
  name: string;
  plural: string;
  icon: string;
  color: Color;
  fields: DraftField[];
  /** The `key` of the field it is grouped by. */
  groupBy?: number;
  covers: boolean;
  folder: string;
}

let keys = 0;
export const newKey = () => ++keys;

/** "Recipe" → "Recipes", "Class" → "Classes", "Hobby" → "Hobbies". */
export function pluralOf(name: string): string {
  const n = name.trim();
  if (!n) return '';
  if (/[^aeiou]y$/i.test(n)) return n.slice(0, -1) + 'ies';
  return n + (/(s|x|z|ch|sh)$/i.test(n) ? 'es' : 's');
}

export function draftOf(kind: Kind): Draft {
  const fields = kind.fields.map((f): DraftField => ({ key: newKey(), id: f.id, label: f.label, type: f.type, kind: f.kind, options: (f.options ?? []).map((o) => ({ key: newKey(), name: o.name, color: o.color ?? 'gray', was: o.name })) }));
  return { id: kind.id, name: kind.name, plural: kind.plural, icon: kind.icon, color: kind.color, fields, groupBy: fields.find((f) => f.id === kind.groupBy)?.key, covers: !!kind.covers, folder: kind.folder ?? '' };
}

/** A colour no kind has yet, so each one is told apart. */
export const freeColor = (kinds: Kind[]): Color => COLORS.find((c) => !kinds.some((k) => k.color === c)) ?? COLORS[kinds.length % COLORS.length];

export const emptyDraft = (kinds: Kind[]): Draft => ({ name: '', plural: '', icon: 'star', color: freeColor(kinds), fields: [], covers: false, folder: '' });

/** What to start a new kind from. */
export const STARTERS: Array<{ name: string; icon: string; color: Color; covers?: boolean; fields: Array<[label: string, type: FieldType, options?: Array<[string, Color]>, kind?: string]> }> = [
  { name: 'Recipe', icon: 'chef-hat', color: 'orange', covers: true, fields: [['Status', 'select', [['To try', 'blue'], ['Made once', 'gold'], ['Keeper', 'green']]], ['Serves', 'number'], ['Time', 'text'], ['From', 'url']] },
  { name: 'Trip', icon: 'plane', color: 'teal', covers: true, fields: [['Status', 'select', [['Dreaming', 'purple'], ['Planned', 'gold'], ['Been', 'green']]], ['Leaving', 'date'], ['Back', 'date'], ['With', 'items', undefined, 'person']] },
  { name: 'Place', icon: 'map-pin', color: 'red', fields: [['Status', 'select', [['Want to go', 'pink'], ['Been', 'green'], ['Go again', 'gold']]], ['Where', 'text'], ['Map', 'url']] },
  { name: 'Meeting', icon: 'users-round', color: 'blue', fields: [['When', 'date'], ['With', 'items', undefined, 'person'], ['About', 'items']] },
];

export function starterDraft(s: (typeof STARTERS)[number], kinds: Kind[]): Draft {
  const fields = s.fields.map(([label, type, options, kind]): DraftField => ({ key: newKey(), label, type, kind: kinds.some((k) => k.id === kind) ? kind : undefined, options: (options ?? []).map(([name, color]) => ({ key: newKey(), name, color })) }));
  return { name: s.name, plural: '', icon: s.icon, color: s.color, fields, groupBy: fields.find((f) => f.type === 'select')?.key, covers: !!s.covers, folder: '' };
}

// ------------------------------------------------------------ what it is called in the files

/** Cabinet says `status` itself, so a field called that is kept as its own kinds keep theirs. */
const INSTEAD: Record<string, string> = { status: 'stage' };

/** Each field's frontmatter key. A new one is made from its name. */
function fieldIds(d: Draft): Map<number, string> {
  const ids = new Map(d.fields.flatMap((f) => (f.id ? [[f.key, f.id] as const] : [])));
  for (const f of d.fields) {
    if (f.id) continue;
    // A name in another alphabet has no letters a key can have.
    const key = toKey(f.label) || 'field';
    const other = INSTEAD[key];
    ids.set(f.key, other && ![...ids.values()].includes(other) ? other : key);
  }
  return ids;
}

/** Things Cabinet has besides kinds, and the address of the editor itself. */
const TAKEN: Record<string, string> = { canvas: 'Cabinet has canvases of its own already', task: 'Cabinet has tasks of its own already', new: 'Give it another name' };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface Problems {
  name?: string;
  plural?: string;
  folder?: string;
  /** By the field's `key`. */
  fields: Record<number, string>;
}

/** Where new ones go. One that was just made gets a folder by its own name. */
export const folderOf = (d: Draft) => d.folder.trim() || (d.id ? '' : d.plural.trim() || pluralOf(d.name));

/** What has to change before it can be saved, each next to where it is. `null` when it is fine. */
export function problemsOf(d: Draft, kinds: Kind[]): Problems | null {
  const out: Problems = { fields: {} };
  const others = kinds.filter((k) => k.id !== d.id);
  const id = d.id ?? (toKey(d.name) || 'kind');
  const taken = others.find((k) => same(k.name, d.name) || (!d.id && k.id === id));
  if (!d.name.trim()) out.name = 'Give it a name';
  else if (taken) out.name = `There is a kind called ${taken.name} already`;
  else if (!d.id && TAKEN[id]) out.name = TAKEN[id];
  const plural = d.plural.trim() && others.find((k) => same(k.plural, d.plural));
  if (plural && !out.name) out.plural = `That is what ${plural.name.toLowerCase()} is called in lists already`;
  try {
    cleanFolderPath(folderOf(d));
  } catch (e) {
    out.folder = (e as Error).message;
  }
  const ids = fieldIds(d);
  for (const f of d.fields) {
    const key = ids.get(f.key)!;
    if (!f.label.trim()) out.fields[f.key] = 'Give it a name, or remove it';
    else if (d.fields.some((x) => x.key < f.key && (same(x.label, f.label) || ids.get(x.key) === key))) out.fields[f.key] = `There is another field called ${f.label.trim()}`;
    else if (!f.id && RESERVED_KEYS.has(key)) out.fields[f.key] = `Cabinet uses “${key}” itself. Call it something else.`;
    else if (f.type === 'select' && !f.options.some((o) => o.name.trim())) out.fields[f.key] = 'Add something to choose from';
    else {
      const names = f.options.map((o) => o.name.trim().toLowerCase()).filter(Boolean);
      if (f.type === 'select' && new Set(names).size < names.length) out.fields[f.key] = 'Two of these are called the same';
    }
  }
  return out.name || out.plural || out.folder || Object.keys(out.fields).length ? out : null;
}

/** The kind as it is saved. What the editor doesn't show (its types, its view) stays as it was. */
export function kindFrom(d: Draft, was?: Kind): Kind {
  const ids = fieldIds(d);
  const fields = d.fields.map((f): KindField => {
    const field: KindField = { id: ids.get(f.key)!, label: f.label.trim(), type: f.type };
    if (f.type === 'select') field.options = f.options.filter((o) => o.name.trim()).map((o) => ({ name: o.name.trim(), color: o.color }));
    if (f.type === 'items' && f.kind) field.kind = f.kind;
    return field;
  });
  const { groupBy: _g, covers: _c, folder: _f, ...rest } = was ?? ({} as Partial<Kind>);
  const group = d.fields.find((f) => f.key === d.groupBy && f.type === 'select');
  const folder = cleanFolderPath(folderOf(d));
  return {
    ...rest,
    id: d.id ?? (toKey(d.name) || 'kind'),
    name: d.name.trim(),
    plural: d.plural.trim() || pluralOf(d.name),
    icon: d.icon,
    color: d.color,
    fields,
    ...(group && { groupBy: ids.get(group.key)! }),
    ...(d.covers && { covers: true }),
    ...(folder && { folder }),
  };
}

/** All the kinds, with this one in them: in its place, or before the one it should come before. */
export function withKind(kinds: Kind[], kind: Kind, before: string | null): Kind[] {
  const rest = kinds.filter((k) => k.id !== kind.id);
  const at = before === null ? -1 : rest.findIndex((k) => k.id === before);
  rest.splice(at < 0 ? rest.length : at, 0, kind);
  return rest;
}

/** Choices that got another name: what items say has to change with them. */
export function renamedOptions(d: Draft): Array<{ field: string; from: string; to: string }> {
  return d.fields.flatMap((f) => (f.id && f.type === 'select' ? f.options.flatMap((o) => (o.was && o.name.trim() && o.was !== o.name.trim() ? [{ field: f.id!, from: o.was, to: o.name.trim() }] : [])) : []));
}

/** Home's blocks ask for a stage by its name, so they follow. */
export const renameInHome =
  (kind: string, renames: ReturnType<typeof renamedOptions>): Op =>
  (home) =>
    home.map((c) => ({
      ...c,
      blocks: c.blocks.map((b) => {
        if (b.type !== 'kind' || b.kind !== kind || !b.where) return b;
        const where = Object.fromEntries(Object.entries(b.where).map(([field, v]) => [field, renames.find((r) => r.field === field && r.from.toLowerCase() === String(v).toLowerCase())?.to ?? v]));
        return { ...b, where };
      }),
    }));

/** A pinned search for a stage that is called something else now. `kinds`: as they were. */
export function renameInSearch(text: string, kind: Kind, kinds: Kind[], renames: ReturnType<typeof renamedOptions>, today: string): string {
  const { filters } = parseFind(text, kinds, today);
  const asked = filters.filter((f) => f.key === 'kind' && !f.not).map((f) => f.value);
  if (asked.length && !asked.includes(kind.id)) return text;
  const says = (k: Kind, field: string, value: string) => !!k.fields.find((f) => f.id === field)?.options?.some((o) => o.name.toLowerCase() === value.toLowerCase());
  let out = text;
  for (const f of [...filters].reverse()) {
    const to = renames.find((r) => (f.key === r.field || (f.key === 'stage' && r.field === kind.groupBy)) && r.from.toLowerCase() === f.value.toLowerCase());
    // Another kind still has one called that, and the search is for both.
    if (!to || (!asked.length && kinds.some((k) => k.id !== kind.id && says(k, f.key === 'stage' ? (k.groupBy ?? '') : f.key, f.value)))) continue;
    out = out.slice(0, f.at[0]) + (f.not ? '-' : '') + writeFilter(f.key, to.to) + out.slice(f.at[1]);
  }
  return out;
}

export const isFixed = (d: Pick<Draft, 'id'>) => !!d.id && FIXED_KINDS.includes(d.id);

/** An item of a list moved to another place in it. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
