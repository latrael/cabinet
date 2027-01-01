// Kinds, fields and days as agents give them: found by any name, checked, and written the way the app writes them.
// Every message says what would have been right, so an agent can try again without reading anything else.
import { existsSync } from 'node:fs';
import {
  DAY_KIND,
  addDays,
  dayOf,
  fieldList,
  groupField,
  isDay,
  kindOf,
  parseProgress,
  safeZone,
  type FieldValue,
  type Item,
  type ItemSummary,
  type ItemType,
  type Kind,
  type KindField,
  type Library,
} from '@cabinet/core';
import type { CanvasToolContext } from './canvases.ts';

export interface ToolContext extends CanvasToolContext {
  /** An item's text changed: meaning search has to follow. */
  changed: (id: string) => void;
}

/** What an agent may give for a field: null clears it. */
export type FieldInput = string | number | boolean | string[] | null;
export type FieldsInput = Record<string, FieldInput>;

/** Where the server remembers the owner's time zone (`ZONE_KEY` in apps/server/src/home.ts). */
const ZONE_KEY = 'timeZone';
/** The prints that come with Cabinet, as in apps/web/src/lib/pictures.ts. */
export const PRINTS = ['wave', 'fuji', 'blossom', 'snow', 'peak', 'coast', 'moon', 'boats', 'town'];

const plain = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
export const sameWords = (a: string, b: string) => plain(a) === plain(b);

// ------------------------------------------------------------ days

export const zoneOf = (lib: Library) => safeZone(lib.state.get(ZONE_KEY));
/** The day it is where the owner lives. */
export const todayOf = (lib: Library) => dayOf(new Date(), zoneOf(lib));

/** `today`, `yesterday`, `tomorrow` or a date. */
export function dayFrom(value: string | undefined, lib: Library): string {
  const v = value?.trim().toLowerCase() || 'today';
  const at = ['yesterday', 'today', 'tomorrow'].indexOf(v);
  if (at >= 0) return addDays(todayOf(lib), at - 1);
  if (!isDay(v)) throw new Error(`“${value}” isn't a day. Give YYYY-MM-DD, today, yesterday or tomorrow.`);
  return v;
}

// ------------------------------------------------------------ kinds

const nameField = (f: KindField) => `${f.id} (${f.type === 'select' ? (f.options ?? []).map((o) => o.name).join(', ') : f.type === 'items' && f.kind ? `items of kind ${f.kind}` : f.type})`;
export const nameFields = (kind: Kind) => (kind.fields.length ? `The fields of ${kind.name} are ${kind.fields.map(nameField).join('; ')}.` : `${kind.name} has no fields.`);

/** A kind by its id or its name, one or many. */
export function findKind(lib: Library, ref: string): Kind {
  const kinds = lib.kinds();
  const kind = kinds.find((k) => k.id === ref) ?? kinds.find((k) => [k.id, k.name, k.plural].some((n) => sameWords(n, ref)));
  if (!kind) throw new Error(`There is no kind called “${ref}”. Kinds: ${kinds.map((k) => k.id).join(', ')}.`);
  return kind;
}

/** A field by its id or label. `stage` is the field a kind is grouped by, whatever it is called. */
export function fieldIn(kind: Kind, key: string): KindField | undefined {
  return kind.fields.find((f) => f.id === key) ?? kind.fields.find((f) => sameWords(f.id, key) || sameWords(f.label, key)) ?? (plain(key) === 'stage' ? groupField(kind) : undefined);
}

/** The fields of its kind that an item has filled in. */
export function ownFields(item: Pick<ItemSummary, 'type' | 'kind' | 'fields'>, kinds: Kind[]): Record<string, FieldValue> {
  return Object.fromEntries(kindOf(item, kinds).fields.flatMap((f) => (item.fields?.[f.id] === undefined ? [] : [[f.id, item.fields[f.id]]])));
}

function optionOf(field: KindField, value: string): string {
  const option = field.options?.find((o) => sameWords(o.name, value));
  if (!option) throw new Error(`“${value}” isn't an option for ${field.id}. Options: ${(field.options ?? []).map((o) => o.name).join(', ')}.`);
  return option.name;
}

/** `[[slug]]`, or by id when another item answers to the same name. */
function linkTo(lib: Library, item: Item): string {
  return lib.resolveLink(item.slug) === item.id ? `[[${item.slug}]]` : `[[${item.id}|${item.title.replace(/[|[\]]/g, ' ').trim()}]]`;
}

function fieldValue(ctx: ToolContext, field: KindField, given: Exclude<FieldInput, null>): FieldValue | null {
  const lib = ctx.lib();
  const list = fieldList(given).map((s) => s.trim());
  if (!list.length) return null;
  if (field.type === 'items') {
    return list.map((ref) => {
      const item = ctx.resolve(ref);
      const kind = kindOf(lib.index.getSummary(item.id)!, lib.kinds());
      if (field.kind && kind.id !== field.kind) throw new Error(`${field.id} holds items of kind ${field.kind}, and “${item.title}” is a ${kind.id}. Give it that kind first (set_fields), or make one (create_note).`);
      return linkTo(lib, item);
    });
  }
  if (list.length > 1) throw new Error(`${field.id} holds one value, not a list.`);
  const [v] = list;
  const wrong = (what: string) => new Error(`“${v}” doesn't fit ${field.id}. Give ${what}.`);
  switch (field.type) {
    case 'select':
      return optionOf(field, v);
    case 'date':
      return dayFrom(v, lib);
    case 'number':
      if (!Number.isFinite(Number(v))) throw wrong('a number');
      return Number(v);
    case 'progress': {
      const p = parseProgress(v);
      if (!p) throw wrong('how far it is, such as 3/15');
      return p.join('/');
    }
    case 'url':
      if (!/^https?:\/\/[^\s.]+\S*$/i.test(v)) throw wrong('a web address that starts with https://');
      return v;
    default:
      if (v.length > 500) throw new Error(`${field.id} can be 500 characters at most; this is ${v.length}.`);
      return v;
  }
}

/** What to write in the frontmatter for these fields. `has` is what is there now: leftovers from another kind may be cleared. */
function checkFields(ctx: ToolContext, kind: Kind, given: FieldsInput | undefined, has: Record<string, FieldValue> = {}): Record<string, FieldValue | null> {
  const out: Record<string, FieldValue | null> = {};
  for (const [key, value] of Object.entries(given ?? {})) {
    const field = fieldIn(kind, key);
    if (field) out[field.id] = value === null ? null : fieldValue(ctx, field, value);
    else if (value === null && key in has) out[key] = null;
    else throw new Error(`${kind.name} has no field “${key}”. ${nameFields(kind)}`);
  }
  return out;
}

/** Field values to filter by. A value no item could have is a mistake, and gets a message instead of an empty answer. */
export function checkFilters(ctx: ToolContext, kinds: Kind[], given: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(given ?? {})) {
    const fields = kinds.flatMap((k) => fieldIn(k, key) ?? []);
    if (!fields.length) throw new Error(`No field is called “${key}”. Fields: ${[...new Set(kinds.flatMap((k) => k.fields.map((f) => f.id)))].join(', ') || 'none'}.`);
    const id = kinds.length > 1 && plain(key) === 'stage' ? 'stage' : fields[0].id;
    if (fields.some((f) => f.type === 'items')) out[id] = ctx.resolve(value).slug;
    else if (fields.every((f) => f.type === 'select')) out[id] = optionOf({ ...fields[0], options: fields.flatMap((f) => f.options ?? []) }, value);
    else out[id] = value;
  }
  return out;
}

function notADay(kind: Kind): Kind {
  if (kind.id === DAY_KIND) throw new Error('Daily notes are made by their date: use add_to_day.');
  return kind;
}

/** Frontmatter for something new: its kind, the first stage (as the app does), and its fields. */
export function newOfKind(ctx: ToolContext, a: { kind?: string; fields?: FieldsInput }, type: ItemType): { kind?: Kind; frontmatter: Record<string, FieldValue | null> } {
  const kinds = ctx.lib().kinds();
  const named = a.kind === undefined ? undefined : notADay(findKind(ctx.lib(), a.kind));
  const group = groupField(named);
  const first = group?.options?.[0] ? { [group.id]: group.options[0].name } : {};
  return { kind: named, frontmatter: { ...(named && { kind: named.id, ...first }), ...checkFields(ctx, named ?? kindOf({ type }, kinds), a.fields) } };
}

/** Frontmatter for a change of kind or fields, and a word about values that don't fit the new kind. */
export function changeOfKind(ctx: ToolContext, item: Item, a: { kind?: string | null; fields?: FieldsInput }): { frontmatter: Record<string, FieldValue | null>; note?: string } {
  const lib = ctx.lib();
  const now = lib.index.getSummary(item.id)!;
  const kind = a.kind ? notADay(findKind(lib, a.kind)) : kindOf(a.kind === null ? { type: now.type } : now, lib.kinds());
  const fields = checkFields(ctx, kind, a.fields, now.fields);
  const left = a.kind === undefined ? [] : kind.fields.filter((f) => f.type === 'select' && !(f.id in fields) && now.fields?.[f.id] !== undefined && !f.options?.some((o) => o.name === now.fields![f.id]));
  return {
    frontmatter: { ...(a.kind !== undefined && { kind: a.kind === null ? null : kind.id }), ...fields },
    ...(left.length && { note: left.map((f) => `${f.id} still says “${String(now.fields![f.id])}”, which ${kind.name} doesn't have. Options: ${f.options!.map((o) => o.name).join(', ')}.`).join(' ') }),
  };
}

/** A picture: a file in the library, a web address or one of the prints. */
export function checkPicture(lib: Library, src: string): string {
  const v = src.trim();
  const prints = PRINTS.map((p) => `print:${p}`);
  if (prints.includes(v) || /^https?:\/\/\S+$/i.test(v)) return v;
  if (v.startsWith('attachments/') && !v.includes('..') && existsSync(lib.abs(v))) return v;
  throw new Error(`“${src}” isn't a picture Cabinet can show. Give a path under attachments/ that exists, a web address, or a print: ${prints.join(', ')}.`);
}
