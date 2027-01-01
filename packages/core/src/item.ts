import { cleanTime, isDay } from './days.ts';
import { findSection, getPreamble, opening, parseMarkdown, splitNotesAndContent } from './format.ts';
import { sha1 } from './ids.ts';
import { DAY_KIND, fieldList, fieldsOf } from './kinds.ts';
import { attachmentKey, extractLinks, linkSentence, isAttachmentTarget, linkKey } from './links.ts';
import { folderKey, isFolderTarget, NOTES_ROOT, TEMPLATES_FOLDER } from './notes.ts';
import { parseMaterial } from './project.ts';
import { parseTasks, type ParsedTask } from './tasks.ts';
import {
  ITEM_TYPES,
  isSourceType,
  PROJECT_STATUSES,
  STATUSES,
  type Frontmatter,
  type Item,
  type ItemSummary,
  type ItemType,
  type LinkKind,
  type ProjectStatus,
  type Status,
} from './types.ts';

export interface IndexedLink {
  target: string;
  key: string;
  kind: LinkKind;
  alias?: string;
  context?: string;
  section?: string;
}

export interface IndexRecord {
  item: Item;
  summary: ItemSummary;
  notes: string; // user-written body (no Content/Timestamps)
  content: string; // extracted content
  links: IndexedLink[];
  keys: Array<{ key: string; priority: number }>;
  tasks: ParsedTask[];
}

const FOLDER_TYPES: Record<string, ItemType> = {
  notes: 'note',
  sources: 'link',
  projects: 'project',
  collections: 'collection',
};

export function inferType(relPath: string): ItemType {
  const top = relPath.split('/')[0];
  return FOLDER_TYPES[top] ?? 'note';
}

export function slugFromPath(relPath: string): string {
  const base = relPath.split('/').pop() ?? relPath;
  return base.replace(/\.md$/i, '');
}

export function pseudoId(relPath: string): string {
  return 'p' + sha1(relPath).slice(0, 25).toUpperCase();
}

function asString(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (v instanceof Date) return v.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const s = String(v).trim();
  return s || undefined;
}

function asStringArray(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  const arr = Array.isArray(v) ? v : String(v).split(',');
  return arr.map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean);
}

/** Build an Item from a file's text. Never throws: malformed files still get indexed. */
export function itemFromText(relPath: string, text: string, mtime?: number): Item {
  const { frontmatter, body } = parseMarkdown(text);
  const fm = frontmatter as Record<string, unknown>;
  const typeRaw = asString(fm.type);
  const type: ItemType = typeRaw && (ITEM_TYPES as readonly string[]).includes(typeRaw) ? (typeRaw as ItemType) : inferType(relPath);
  const slug = slugFromPath(relPath);
  const h1 = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  const title = asString(fm.title) ?? h1 ?? slug.replace(/-/g, ' ');
  const statusRaw = asString(fm.status);
  const status: Status = statusRaw && (STATUSES as readonly string[]).includes(statusRaw) ? (statusRaw as Status) : 'library';
  const fallbackTime = mtime ? new Date(mtime).toISOString().replace(/\.\d{3}Z$/, 'Z') : '';
  const created = asString(fm.created) ?? fallbackTime;
  const updated = asString(fm.updated) ?? created;
  const id = asString(fm.id) ?? pseudoId(relPath);
  const tags = asStringArray(fm.tags);
  const collections = asStringArray(fm.collections);
  const normalized: Frontmatter = {
    ...(fm as object),
    id,
    type,
    title,
    created,
    updated,
  } as Frontmatter;
  if (tags.length) normalized.tags = tags;
  if (collections.length) normalized.collections = collections;
  return {
    id,
    path: relPath,
    slug,
    type,
    title,
    status,
    created,
    updated,
    why: asString(fm.why),
    tags,
    collections,
    frontmatter: normalized,
    body,
    hash: sha1(text),
  };
}

/** The stages of a project from an older library, which has a `project_status`. */
const STAGE_OF: Record<ProjectStatus, string> = { active: 'Active', paused: 'Parked', done: 'Done' };

/** What `kind:` says. A note named after a day is that day's note, also when it doesn't say so. */
function kindSaid(item: Item): string | undefined {
  const said = item.frontmatter.kind;
  if (typeof said === 'string' && said.trim()) return said.trim().toLowerCase();
  return item.type === 'note' && isDay(item.slug) && !item.path.startsWith(`${NOTES_ROOT}/${TEMPLATES_FOLDER}/`) ? DAY_KIND : undefined;
}

export function summarize(item: Item): ItemSummary {
  const fm = item.frontmatter;
  const source = (fm.source ?? {}) as Record<string, unknown>;
  const { notes, content } = splitNotesAndContent(item.body);
  const ps = asString(fm.project_status);
  const projectStatus = ps && (PROJECT_STATUSES as readonly string[]).includes(ps) ? (ps as ProjectStatus) : item.type === 'project' ? 'active' : undefined;
  const fields = { ...(item.type === 'project' && projectStatus && { stage: STAGE_OF[projectStatus] }), ...fieldsOf(fm) };
  const tasks = parseTasks(item.body, isSourceType(item.type));
  const done = tasks.filter((t) => t.done).length;
  return {
    id: item.id,
    path: item.path,
    slug: item.slug,
    type: item.type,
    title: item.title,
    status: item.status,
    created: cleanTime(item.created),
    updated: cleanTime(item.updated),
    why: item.why,
    tags: item.tags,
    collections: item.collections,
    url: asString(source.url),
    site: asString(source.site),
    cover: asString(fm.cover),
    attachment: asString(fm.attachment),
    excerpt: opening(item.type === 'project' ? asString(fm.intent) ?? getPreamble(item.body) : notes || content, 240) || undefined,
    pageCount: item.type === 'pdf' && typeof fm.page_count === 'number' && Number.isSafeInteger(fm.page_count) && fm.page_count > 0 ? fm.page_count : undefined,
    durationSeconds: item.type === 'video' && typeof fm.duration_seconds === 'number' && Number.isFinite(fm.duration_seconds) && fm.duration_seconds > 0 ? fm.duration_seconds : undefined,
    capturedVia: typeof fm.captured_via === 'string' && fm.captured_via ? fm.captured_via : undefined,
    category: typeof fm.category === 'string' && fm.category ? fm.category : undefined,
    kind: kindSaid(item),
    fields: Object.keys(fields).length ? fields : undefined,
    tasks: tasks.length ? { open: tasks.length - done, done } : undefined,
    extraction: asString(fm.extraction) as ItemSummary['extraction'],
    projectStatus,
  };
}

/** The index key a link target is looked up by: a folder, a file or an item. */
export function targetKey(target: string): string {
  if (isFolderTarget(target)) return folderKey(target);
  return isAttachmentTarget(target) ? attachmentKey(target) : linkKey(target);
}

export function buildRecord(relPath: string, text: string, mtime?: number): IndexRecord {
  const item = itemFromText(relPath, text, mtime);
  const summary = summarize(item);
  const { notes, content } = splitNotesAndContent(item.body);

  // Links: body + why. Material entries carry their section and per-project context.
  const links: IndexedLink[] = [];
  const material = item.type === 'project' ? findSection(item.body, 'Material') : undefined;
  const materialInfo = new Map<string, { section: string; context?: string }>();
  if (material) {
    for (const sec of parseMaterial(item.body.slice(material.bodyStart, material.end))) {
      for (const l of sec.lines) if (l.kind === 'item') materialInfo.set(linkKey(l.target), { section: sec.name, context: l.context });
    }
  }
  for (const l of extractLinks(item.body)) {
    const key = targetKey(l.target);
    const inMaterial = material && l.start >= material.bodyStart && l.start < material.end;
    const info = inMaterial ? materialInfo.get(key) : undefined;
    links.push({
      target: l.target,
      key,
      kind: info ? 'material' : l.embed ? 'embed' : 'link',
      alias: l.alias,
      context: info ? info.context : linkSentence(item.body, l),
      section: info ? info.section : undefined,
    });
  }
  if (item.why) {
    for (const l of extractLinks(item.why)) links.push({ target: l.target, key: targetKey(l.target), kind: 'link', alias: l.alias, context: linkSentence(item.why, l) });
  }

  // Fields can point at other items too: `people: ["[[dad]]"]`.
  for (const v of Object.values(summary.fields ?? {})) {
    for (const s of fieldList(v)) for (const l of extractLinks(s)) links.push({ target: l.target, key: targetKey(l.target), kind: 'link', alias: l.alias });
  }

  const keys: Array<{ key: string; priority: number }> = [
    // `[[2026-12-31]]` is the day, whatever else was saved under that name.
    { key: linkKey(item.slug), priority: summary.kind === DAY_KIND ? -1 : 0 },
    { key: item.id.toLowerCase(), priority: 1 },
    { key: linkKey(item.title), priority: 2 },
  ];
  for (const a of asStringArray(item.frontmatter.aliases)) keys.push({ key: linkKey(a), priority: 3 });
  if (summary.attachment) keys.push({ key: attachmentKey(summary.attachment), priority: 4 });
  const seen = new Set<string>();
  const uniqueKeys = keys.filter((k) => (seen.has(k.key) ? false : (seen.add(k.key), true)));

  return { item, summary, notes, content, links, keys: uniqueKeys, tasks: parseTasks(item.body, isSourceType(item.type)) };
}
