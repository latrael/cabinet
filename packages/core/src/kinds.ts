// Kinds: what an item is to its owner (a project, an idea, a class), with a colour, an icon and a few
// fields. Kept in `.cabinet/kinds.json`. Pure module (no Node imports), shared with the web app.
import { folderName, folderOfPath, parentFolder, TEMPLATES_FOLDER } from './notes.ts';
import type { ItemSummary, ItemType } from './types.ts';

export const COLORS = ['green', 'purple', 'gold', 'blue', 'orange', 'teal', 'pink', 'red', 'gray'] as const;
/** Cabinet's own names for colours, each with a light and a dark tone. */
export type Color = (typeof COLORS)[number];

export const FIELD_TYPES = ['text', 'select', 'date', 'url', 'number', 'progress', 'items'] as const;
/** `items` holds `[[links]]` to other items; `progress` is written "3/15". */
export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldOption {
  name: string;
  color?: Color;
}

export interface KindField {
  /** The frontmatter key. */
  id: string;
  label: string;
  type: FieldType;
  /** For `select`. */
  options?: FieldOption[];
  /** For `items`: only offer items of this kind. */
  kind?: string;
}

export const KIND_VIEWS = ['cards', 'board', 'table'] as const;
export type KindView = (typeof KIND_VIEWS)[number];

export interface Kind {
  /** What `kind:` says in the frontmatter. */
  id: string;
  name: string;
  plural: string;
  /** A Lucide icon name, such as `lightbulb`. */
  icon: string;
  color: Color;
  /** Items of these types are of this kind when they don't name one themselves. */
  types?: ItemType[];
  fields: KindField[];
  /** The `select` field a board has its columns by, and lists their filters. */
  groupBy?: string;
  view?: KindView;
  /** Items without a picture of their own get a print as their cover. */
  covers?: boolean;
  /** Where new ones are made, under `notes/`. */
  folder?: string;
}

/** A frontmatter value a field can hold. */
export type FieldValue = string | number | boolean | string[];

/** The kind of ordinary notes. It is always there, and so is the daily note's. */
export const NOTE_KIND = 'note';
export const DAY_KIND = 'day';
export const FIXED_KINDS: readonly string[] = [NOTE_KIND, DAY_KIND];

const opts = (...list: Array<[string, Color]>): FieldOption[] => list.map(([name, color]) => ({ name, color }));

export const DEFAULT_KINDS: Kind[] = [
  {
    id: 'project',
    name: 'Project',
    plural: 'Projects',
    icon: 'box',
    color: 'green',
    types: ['project'],
    covers: true,
    view: 'cards',
    groupBy: 'stage',
    folder: 'Projects',
    fields: [
      { id: 'stage', label: 'Status', type: 'select', options: opts(['Active', 'green'], ['Parked', 'gold'], ['Done', 'blue']) },
      { id: 'next', label: 'Next', type: 'text' },
      { id: 'people', label: 'People', type: 'items', kind: 'person' },
      { id: 'link', label: 'Link', type: 'url' },
    ],
  },
  {
    id: 'idea',
    name: 'Idea',
    plural: 'Ideas',
    icon: 'lightbulb',
    color: 'purple',
    view: 'board',
    groupBy: 'stage',
    folder: 'Ideas',
    fields: [
      { id: 'stage', label: 'Stage', type: 'select', options: opts(['Up next', 'pink'], ['Growing', 'purple'], ['Pocketed', 'orange'], ['Filed', 'gray']) },
      { id: 'next', label: 'First step', type: 'text' },
      { id: 'from', label: 'Grew out of', type: 'items' },
    ],
  },
  {
    id: 'class',
    name: 'Class',
    plural: 'Classes',
    icon: 'graduation-cap',
    color: 'gold',
    covers: true,
    view: 'cards',
    groupBy: 'stage',
    folder: 'Classes',
    fields: [
      { id: 'stage', label: 'Status', type: 'select', options: opts(['In progress', 'gold'], ['Finished', 'green']) },
      { id: 'progress', label: 'Progress', type: 'progress' },
      { id: 'next', label: 'Next', type: 'text' },
      { id: 'course', label: 'Part of', type: 'items', kind: 'class' },
    ],
  },
  {
    id: 'reading',
    name: 'Reading',
    plural: 'Reading',
    icon: 'book-open',
    color: 'blue',
    types: ['article', 'link', 'quote', 'video', 'image', 'pdf'],
    view: 'cards',
    groupBy: 'stage',
    fields: [
      { id: 'stage', label: 'Status', type: 'select', options: opts(['To read', 'blue'], ['Reading', 'gold'], ['Read', 'green']) },
      { id: 'for', label: 'For', type: 'items' },
    ],
  },
  {
    id: 'person',
    name: 'Person',
    plural: 'People',
    icon: 'user-round',
    color: 'orange',
    view: 'cards',
    folder: 'People',
    fields: [
      { id: 'how', label: 'How I know them', type: 'text' },
      { id: 'last_talked', label: 'Last talked', type: 'date' },
    ],
  },
  { id: NOTE_KIND, name: 'Note', plural: 'Notes', icon: 'file-text', color: 'gray', types: ['note', 'text', 'audio', 'collection'], view: 'cards', fields: [] },
  { id: DAY_KIND, name: 'Daily note', plural: 'Daily notes', icon: 'calendar-check', color: 'pink', folder: 'Daily', fields: [] },
];

/** Frontmatter keys with a meaning of their own, so a field can't be called one of these. */
export const RESERVED_KEYS: ReadonlySet<string> = new Set([
  ...['id', 'type', 'title', 'status', 'created', 'updated', 'why', 'tags', 'collections', 'aliases', 'source', 'captured_via', 'attachment', 'cover', 'cover_y', 'icon'],
  ...['extraction', 'page_count', 'summary', 'category', 'duration_seconds', 'kind', 'project_status', 'intent', 'view', 'board'],
]);

const plainValue = (v: unknown): v is string | number | boolean => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean';

/** What the frontmatter says beyond the keys Cabinet uses itself: text, numbers, yes or no, and lists of text. */
export function fieldsOf(frontmatter: Record<string, unknown>): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const [key, v] of Object.entries(frontmatter)) {
    if (RESERVED_KEYS.has(key)) continue;
    if (v instanceof Date) out[key] = v.toISOString().slice(0, 10);
    else if (typeof v === 'string') {
      if (v.trim()) out[key] = v.slice(0, 500);
    } else if (plainValue(v)) out[key] = v;
    else if (Array.isArray(v) && v.length && v.every(plainValue)) out[key] = v.slice(0, 50).map((x) => String(x).slice(0, 500));
  }
  return out;
}

type Kinded = Pick<ItemSummary, 'type' | 'kind'>;

/** The kind of items of this type that don't name one. */
export function kindForType(type: ItemType, kinds: Kind[]): string {
  return kinds.find((k) => k.types?.includes(type))?.id ?? NOTE_KIND;
}

/** The kind an item is of: the one it names, or else the one for its type. */
export function kindIdOf(item: Kinded, kinds: Kind[]): string {
  return item.kind && kinds.some((k) => k.id === item.kind) ? item.kind : kindForType(item.type, kinds);
}

export function kindOf(item: Kinded, kinds: Kind[]): Kind {
  const id = kindIdOf(item, kinds);
  return kinds.find((k) => k.id === id) ?? DEFAULT_KINDS.find((k) => k.id === NOTE_KIND)!;
}

/** How the index finds the items of a kind (see `LibraryIndex.list`). */
export interface KindMatch {
  id: string;
  /** Types whose items belong to it when they don't name a known kind. */
  types: ItemType[];
  known: string[];
}

export function kindMatch(id: string, kinds: Kind[], allTypes: readonly ItemType[]): KindMatch {
  return { id, types: allTypes.filter((t) => kindForType(t, kinds) === id), known: kinds.map((k) => k.id) };
}

export function groupField(kind: Kind | undefined): KindField | undefined {
  return kind?.groupBy ? kind.fields.find((f) => f.id === kind.groupBy && f.type === 'select') : undefined;
}

/** Stages where nothing is going on: those items sit quietly at the end of a list. */
export const isResting = (stage: FieldValue | undefined): boolean => typeof stage === 'string' && /^(parked|paused|on hold|done|finished|shipped|filed|archived|dropped|read)$/i.test(stage.trim());

/** A field's values as a list of text, whatever it holds. */
export function fieldList(v: FieldValue | undefined): string[] {
  if (v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).map(String).filter((s) => s.trim());
}

/** The target of a value written as `[[slug]]` or `[[slug|label]]`, or null when it is plain text. */
export function linkTarget(value: string): string | null {
  return /^\s*\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]\s*$/.exec(value)?.[1].trim() ?? null;
}

/** "3/15" → [3, 15]. */
export function parseProgress(v: FieldValue | undefined): [done: number, total: number] | null {
  const m = typeof v === 'string' ? /^\s*(\d{1,5})\s*(?:\/|of)\s*(\d{1,5})\s*$/i.exec(v) : null;
  if (!m || Number(m[2]) < 1) return null;
  return [Math.min(Number(m[1]), Number(m[2])), Number(m[2])];
}

/** "Idea: Garden sensors" or "Idea - Garden sensors": the word before, and the rest. */
const PREFIX_RE = /^([\p{L} ]{2,24})(?::| [-–—])\s+(\S.*)$/u;
const slug = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, '-');

/** The title without the kind said twice: an idea called "Idea: Garden sensors" is "Garden sensors" in a list of ideas. */
export function shortTitle(title: string, kind: Pick<Kind, 'name'> | undefined): string {
  if (!kind) return title;
  const m = PREFIX_RE.exec(title);
  const word = kind.name.toLowerCase();
  return m && (m[1].toLowerCase() === word || m[1].toLowerCase() === `${word} area`) ? m[2][0].toUpperCase() + m[2].slice(1) : title;
}

/** What comes after a word the title starts with, or nothing. */
const after = (title: string, word: string) => (title.toLowerCase().startsWith(`${word.toLowerCase()} `) ? title.slice(word.length + 1) : '');

/** Whether a few words name a kind: "Ideas", "idea area", "Side projects". */
function names(words: string, k: Kind): boolean {
  const s = slug(words);
  const own = [k.name, k.plural].map(slug);
  // "Speed reading" is not about things to read, so only kinds with a plural of their own are found at the end.
  return s === slug(k.id) || own.includes(s) || s === `${own[0]}-area` || (own[0] !== own[1] && own.some((w) => s.endsWith(`-${w}`)));
}

/**
 * The kind a folder is for. Only its own notes count: what is in `Projects/Lantern/` is about the lantern,
 * except the note named after that folder. Folders for a year or a stage are looked through: `Ideas/2025/`, `Projects/Parked/`.
 */
function kindOfFolder(path: string, kinds: Kind[]): string | null {
  let folder = folderOfPath(path);
  const file = slug(path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''));
  if (folder && (file === slug(folderName(folder)) || file === 'index' || file === 'readme')) folder = parentFolder(folder);
  for (; folder; folder = parentFolder(folder)) {
    const name = folderName(folder);
    const kind = kinds.find((k) => k.folder?.toLowerCase() === folder.toLowerCase() || names(name, k));
    if (kind) return kind.id;
    const stage = kinds.some((k) => groupField(k)?.options?.some((o) => o.name.toLowerCase() === name.toLowerCase()));
    if (!stage && !/^\d{4}([-_ ]\d{2})?$/.test(name) && !/^(archived?|old)$/i.test(name)) return null;
  }
  return null;
}

/**
 * A kind for an item that doesn't name one, going by its title ("Idea: …"), the folder it is in, its tags
 * and what Cabinet took it for when it was saved. Null when there is nothing to go by.
 */
export function suggestKind(item: Pick<ItemSummary, 'type' | 'kind' | 'title' | 'tags' | 'category'> & { path?: string }, kinds: Kind[]): string | null {
  if (item.kind && kinds.some((k) => k.id === item.kind)) return null;
  const path = item.path ?? '';
  // A template for an idea isn't one, and neither is a day.
  if (path.startsWith(`notes/${TEMPLATES_FOLDER}/`) || /\/\d{4}-\d{2}-\d{2}\.md$/.test(path)) return null;
  const now = kindForType(item.type, kinds);
  const open = kinds.filter((k) => !FIXED_KINDS.includes(k.id) && k.id !== now);
  const prefix = PREFIX_RE.exec(item.title)?.[1];
  const byTitle = open.find((k) => (prefix && names(prefix, k)) || (k.name !== k.plural && /^(for|about) \S/i.test(after(item.title, k.name))));
  if (byTitle) return byTitle.id;
  const byFolder = kindOfFolder(path, open);
  if (byFolder) return byFolder;
  const byTag = item.tags.map((t) => open.find((k) => [k.id, k.name, k.plural].some((w) => slug(w) === t.toLowerCase()))).find(Boolean);
  if (byTag) return byTag.id;
  return item.category ? (open.find((k) => k.id === item.category)?.id ?? null) : null;
}

const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
/** A name made into an id: "Next step" → `next_step`. */
export function toKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 32);
}

/** What is in there beyond the keys Cabinet knows. It stays in the file. */
const others = (raw: Record<string, unknown>, known: string[]) => Object.fromEntries(Object.entries(raw).filter(([k]) => !known.includes(k) && k !== '__proto__'));
const KIND_KEYS = ['id', 'name', 'plural', 'icon', 'color', 'types', 'fields', 'groupBy', 'view', 'covers', 'folder'];

const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const color = (v: unknown, or: Color): Color => ((COLORS as readonly unknown[]).includes(v) ? (v as Color) : or);

function cleanField(raw: unknown): KindField | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const label = text(r.label) || text(r.id).replace(/_/g, ' ');
  const id = text(r.id) || toKey(label);
  if (!label) return null;
  if (!KEY_RE.test(id)) throw new Error(`“${id}” can’t be a field name. Use small letters, numbers and _.`);
  if (RESERVED_KEYS.has(id)) throw new Error(`“${id}” is already used by Cabinet. Give the field another name.`);
  const type = (FIELD_TYPES as readonly unknown[]).includes(r.type) ? (r.type as FieldType) : 'text';
  const field: KindField = { ...others(r, ['id', 'label', 'type', 'options', 'kind']), id, label, type };
  if (type === 'select') {
    const seen = new Set<string>();
    field.options = (Array.isArray(r.options) ? r.options : [])
      .map((o, i): FieldOption => {
        const v = (typeof o === 'string' ? { name: o } : (o ?? {})) as Record<string, unknown>;
        return { ...others(v, ['name', 'color']), name: text(v.name, 40), color: color(v.color, COLORS[i % COLORS.length]) };
      })
      .filter((o) => o.name && !seen.has(o.name.toLowerCase()) && seen.add(o.name.toLowerCase()));
  }
  if (type === 'items' && text(r.kind)) field.kind = text(r.kind);
  return field;
}

/** Kinds as they come from the file, the app or an agent, made safe to use. Throws on what can't be fixed. */
export function cleanKinds(raw: unknown, types: readonly ItemType[]): Kind[] {
  if (!Array.isArray(raw)) throw new Error('Kinds must be a list');
  const out: Kind[] = [];
  for (const entry of raw) {
    const r = (entry ?? {}) as Record<string, unknown>;
    const name = text(r.name, 40) || text(r.id).replace(/_/g, ' ');
    const id = text(r.id) || toKey(name);
    if (!name) throw new Error('Give the kind a name');
    if (!KEY_RE.test(id)) throw new Error(`“${id}” can’t be a kind. Use small letters, numbers and _.`);
    if (out.some((k) => k.id === id)) throw new Error(`There are two kinds called “${id}”`);
    const fields: KindField[] = [];
    for (const f of Array.isArray(r.fields) ? r.fields : []) {
      const field = cleanField(f);
      if (!field) continue;
      if (fields.some((x) => x.id === field.id)) throw new Error(`“${name}” has two fields called “${field.id}”`);
      fields.push(field);
    }
    const icon = typeof r.icon === 'string' && /^[a-z0-9-]{1,40}$/.test(r.icon) ? r.icon : 'circle';
    const kind: Kind = { ...others(r, KIND_KEYS), id, name, plural: text(r.plural, 40) || `${name}s`, icon, color: color(r.color, 'gray'), fields };
    const claimed = (Array.isArray(r.types) ? r.types : []).filter((t): t is ItemType => (types as readonly unknown[]).includes(t) && !out.some((k) => k.types?.includes(t as ItemType)));
    if (claimed.length) kind.types = claimed;
    if (fields.some((f) => f.id === r.groupBy && f.type === 'select')) kind.groupBy = String(r.groupBy);
    if ((KIND_VIEWS as readonly unknown[]).includes(r.view)) kind.view = r.view as KindView;
    if (r.covers) kind.covers = true;
    const folder = text(r.folder, 80).replace(/^\/+|\/+$/g, '');
    if (folder) kind.folder = folder;
    out.push(kind);
  }
  for (const id of FIXED_KINDS) if (!out.some((k) => k.id === id)) out.push(structuredClone(DEFAULT_KINDS.find((k) => k.id === id)!));
  return out;
}
