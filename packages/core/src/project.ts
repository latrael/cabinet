// Project body model: `## Material` with `###` sections of `- [[slug]]: context` lines,
// plus Notes / Questions / Checklist sections. Pure module, shared by server and web.
import { getSection, setSection, splitSections } from './format.ts';
import type { BoardPoint, ItemSummary, ItemType, ProjectBoardPositions } from './types.ts';

export interface MaterialEntry {
  kind: 'item';
  target: string;
  alias?: string;
  context?: string;
}
export interface MaterialText {
  kind: 'text';
  raw: string;
}
export type MaterialLine = MaterialEntry | MaterialText;

export interface MaterialSection {
  name: string; // '' for entries before the first ### heading
  lines: MaterialLine[];
}

export interface ChecklistItem {
  done: boolean;
  text: string;
}

export interface ProjectModel {
  material: MaterialSection[];
  notes: string;
  questions: string[];
  checklist: ChecklistItem[];
}

const ENTRY_RE = /^\s*[-*+]\s+\[\[([^\[\]\n]+?)\]\]\s*(?::\s*(.*))?$/;

export function parseMaterial(text: string): MaterialSection[] {
  const sections: MaterialSection[] = [{ name: '', lines: [] }];
  for (const line of text.split('\n')) {
    const h = /^###\s+(.*)$/.exec(line);
    if (h) {
      sections.push({ name: h[1].trim(), lines: [] });
      continue;
    }
    const cur = sections[sections.length - 1];
    const m = ENTRY_RE.exec(line);
    if (m) {
      const inner = m[1];
      const pipe = inner.indexOf('|');
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : undefined;
      const context = m[2]?.trim() || undefined;
      cur.lines.push({ kind: 'item', target, alias, context });
    } else if (line.trim() !== '') {
      cur.lines.push({ kind: 'text', raw: line });
    }
  }
  if (sections[0].lines.length === 0) sections.shift();
  return sections;
}

export function serializeMaterial(sections: MaterialSection[]): string {
  const parts: string[] = [];
  for (const s of sections) {
    const lines = s.lines.map((l) =>
      l.kind === 'text' ? l.raw : `- [[${l.target}${l.alias ? '|' + l.alias : ''}]]${l.context ? ': ' + l.context : ''}`,
    );
    if (s.name) parts.push([`### ${s.name}`, ...lines].join('\n'));
    else if (lines.length) parts.push(lines.join('\n'));
  }
  return parts.join('\n\n');
}

export function parseList(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((l) => /^\s*[-*+]\s+(?!\[[ xX]\]\s)(.*)$/.exec(l)?.[1]?.trim())
    .filter((x): x is string => !!x);
}

export function parseChecklist(text: string | undefined): ChecklistItem[] {
  if (!text) return [];
  const out: ChecklistItem[] = [];
  for (const l of text.split('\n')) {
    const m = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(l);
    if (m) out.push({ done: m[1] !== ' ', text: m[2].trim() });
  }
  return out;
}

export function parseProject(body: string): ProjectModel {
  return {
    material: parseMaterial(getSection(body, 'Material') ?? ''),
    notes: getSection(body, 'Notes') ?? '',
    questions: parseList(getSection(body, 'Questions')),
    checklist: parseChecklist(getSection(body, 'Checklist')),
  };
}

const ORDER = ['Material', 'Notes', 'Questions', 'Checklist', 'Board notes'];

function before(heading: string): string[] {
  return ORDER.slice(ORDER.indexOf(heading) + 1);
}

/** Write the material model back into the body, in place. */
export function writeMaterial(body: string, sections: MaterialSection[]): string {
  return setSection(body, 'Material', serializeMaterial(sections), { before: before('Material') });
}

export function writeQuestions(body: string, questions: string[]): string {
  const text = questions.map((q) => `- ${q}`).join('\n');
  return setSection(body, 'Questions', questions.length ? text : '', { before: before('Questions') });
}

export function writeChecklist(body: string, items: ChecklistItem[]): string {
  const text = items.map((c) => `- [${c.done ? 'x' : ' '}] ${c.text}`).join('\n');
  return setSection(body, 'Checklist', items.length ? text : '', { before: before('Checklist') });
}

export function writeNotes(body: string, notes: string): string {
  return setSection(body, 'Notes', notes, { before: before('Notes') });
}

export interface BoardNote {
  id: string;
  text: string;
}

const BOARD_NOTE = /^- \[([a-zA-Z0-9_-]+)\](?: (.*))?$/;

function boardNoteEntries(lines: string[]) {
  const entries: Array<BoardNote & { start: number; end: number }> = [];
  for (let start = 0; start < lines.length; start++) {
    const match = BOARD_NOTE.exec(lines[start]);
    if (!match) continue;
    const text = [match[2] ?? ''];
    let end = start + 1;
    while (lines[end]?.startsWith('  ')) text.push(lines[end++].slice(2));
    entries.push({ id: match[1], text: text.join('\n').trim(), start, end });
    start = end - 1;
  }
  return entries;
}

export function parseBoardNotes(body: string): BoardNote[] {
  const notes = boardNoteEntries((getSection(body, 'Board notes') ?? '').split('\n'));
  return notes.map(({ id, text }) => ({ id, text }));
}

/** Edit one sticky while preserving the rest of the section, including ordinary Markdown. */
export function setBoardNote(body: string, id: string, text: string | null): string {
  const section = getSection(body, 'Board notes');
  const lines = section ? section.split('\n') : [];
  const entry = boardNoteEntries(lines).find((e) => e.id === id);
  if (!entry && text === null) return body;
  const replacement = text === null ? [] : text.trim().split(/\r?\n/).map((line, i) => (i ? `  ${line}` : `- [${id}] ${line}`));
  const start = entry?.start ?? lines.length;
  lines.splice(start, (entry?.end ?? start) - start, ...replacement);
  return setSection(body, 'Board notes', lines.join('\n').trim() ? lines.join('\n') : null);
}

/** Read hand-edited positions defensively. Unrecognized layout fields round-trip on edits. */
export function boardPositions(value: unknown): ProjectBoardPositions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const board = { ...value } as ProjectBoardPositions;
  for (const group of ['cards', 'piles', 'stickies'] as const) {
    const positions = board[group];
    if (!positions || typeof positions !== 'object' || Array.isArray(positions)) {
      delete board[group];
      continue;
    }
    board[group] = Object.fromEntries(Object.entries(positions).filter((entry): entry is [string, BoardPoint] => {
      const [, point] = entry;
      return Array.isArray(point) && point.length === 2 && point.every((n) => Number.isFinite(n) && Math.abs(n) <= 1_000_000);
    }));
  }
  return board;
}

// ---------------------------------------------------------------------------
// Material operations. All return new arrays (never mutate input).

function clone(sections: MaterialSection[]): MaterialSection[] {
  return sections.map((s) => ({ name: s.name, lines: s.lines.map((l) => ({ ...l })) }));
}

function sameTarget(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function findEntry(sections: MaterialSection[], target: string): { section: number; line: number } | null {
  for (let s = 0; s < sections.length; s++) {
    const i = sections[s].lines.findIndex((l) => l.kind === 'item' && sameTarget(l.target, target));
    if (i >= 0) return { section: s, line: i };
  }
  return null;
}

export function materialTargets(sections: MaterialSection[]): string[] {
  return sections.flatMap((s) => s.lines.filter((l): l is MaterialEntry => l.kind === 'item').map((l) => l.target));
}

export function addSection(sections: MaterialSection[], name: string): MaterialSection[] {
  const out = clone(sections);
  if (!out.some((s) => s.name.toLowerCase() === name.toLowerCase())) out.push({ name, lines: [] });
  return out;
}

export function renameSection(sections: MaterialSection[], from: string, to: string): MaterialSection[] {
  return clone(sections).map((s) => (s.name === from ? { ...s, name: to } : s));
}

/** Remove a section; its entries move to the unsectioned group at the top. */
export function removeSection(sections: MaterialSection[], name: string): MaterialSection[] {
  const out = clone(sections);
  const idx = out.findIndex((s) => s.name === name);
  if (idx < 0) return out;
  const [removed] = out.splice(idx, 1);
  const items = removed.lines.filter((l) => l.kind === 'item');
  if (items.length) {
    let top = out.find((s) => s.name === '');
    if (!top) {
      top = { name: '', lines: [] };
      out.unshift(top);
    }
    top.lines.push(...items);
  }
  return out;
}

export function moveSection(sections: MaterialSection[], name: string, toIndex: number): MaterialSection[] {
  const out = clone(sections);
  const idx = out.findIndex((s) => s.name === name);
  if (idx < 0) return out;
  const [s] = out.splice(idx, 1);
  out.splice(Math.max(0, Math.min(toIndex, out.length)), 0, s);
  return out;
}

/** Add an entry (or update its context if already present in that section). */
export function addEntry(
  sections: MaterialSection[],
  target: string,
  opts: { section?: string; context?: string; index?: number } = {},
): MaterialSection[] {
  let out = clone(sections);
  const existing = findEntry(out, target);
  if (existing) {
    const entry = out[existing.section].lines[existing.line] as MaterialEntry;
    if (opts.context !== undefined) entry.context = opts.context || undefined;
    if (opts.section !== undefined && out[existing.section].name !== opts.section) {
      return moveEntry(out, target, opts.section, opts.index ?? Number.MAX_SAFE_INTEGER);
    }
    return out;
  }
  const name = opts.section ?? '';
  let sec = out.find((s) => s.name === name);
  if (!sec) {
    out = name === '' ? [{ name: '', lines: [] }, ...out] : [...out, { name, lines: [] }];
    sec = out.find((s) => s.name === name)!;
  }
  const entry: MaterialEntry = { kind: 'item', target, context: opts.context || undefined };
  insertEntry(sec, entry, opts.index);
  return out;
}

function insertEntry(sec: MaterialSection, entry: MaterialEntry, index?: number) {
  // index counts only item lines
  const itemPositions = sec.lines.map((l, i) => (l.kind === 'item' ? i : -1)).filter((i) => i >= 0);
  if (index === undefined || index >= itemPositions.length) {
    const last = itemPositions.length ? itemPositions[itemPositions.length - 1] + 1 : sec.lines.length;
    sec.lines.splice(last, 0, entry);
  } else {
    sec.lines.splice(itemPositions[Math.max(0, index)], 0, entry);
  }
}

export function removeEntry(sections: MaterialSection[], target: string): MaterialSection[] {
  const out = clone(sections);
  const pos = findEntry(out, target);
  if (pos) out[pos.section].lines.splice(pos.line, 1);
  return out;
}

export function setEntryContext(sections: MaterialSection[], target: string, context: string): MaterialSection[] {
  const out = clone(sections);
  const pos = findEntry(out, target);
  if (pos) (out[pos.section].lines[pos.line] as MaterialEntry).context = context.trim() || undefined;
  return out;
}

/** Move an entry to `toSection` at item index `toIndex` (creating the section if needed). */
export function moveEntry(sections: MaterialSection[], target: string, toSection: string, toIndex: number): MaterialSection[] {
  let out = clone(sections);
  const pos = findEntry(out, target);
  if (!pos) return out;
  const [entry] = out[pos.section].lines.splice(pos.line, 1) as MaterialEntry[];
  let sec = out.find((s) => s.name === toSection);
  if (!sec) {
    out = toSection === '' ? [{ name: '', lines: [] }, ...out] : [...out, { name: toSection, lines: [] }];
    sec = out.find((s) => s.name === toSection)!;
  }
  insertEntry(sec, entry, toIndex);
  return out;
}

/** True when the body has a Material section at all (used to decide where to insert). */
export function hasMaterial(body: string): boolean {
  return splitSections(body).sections.some((s) => s.heading.toLowerCase() === 'material');
}

// ---------------------------------------------------------------------------
// Project previews: a small digest of a project body for list views (Projects
// folder cards, Home "Continue" cards). Pure; the caller supplies a resolver
// from a material target to the item it points at.

export interface ProjectProgress {
  done: number;
  total: number;
}

export interface ProjectNextStep {
  kind: 'question' | 'checklist';
  text: string;
}

/** A material entry with the section it sits in. */
export interface MaterialRef extends MaterialEntry {
  section: string;
}

export interface ProjectDigest {
  entries: MaterialRef[];
  checklist: ProjectProgress;
  nextStep: ProjectNextStep | null;
}

export interface ProjectPreviewEntry {
  id: string;
  slug: string;
  title: string;
  type: ItemType;
  section: string;
  /** Why it matters to this project (the entry's context), else the item's saved why. */
  why?: string;
  excerpt?: string;
  /** Thumbnail source (library-relative path or remote URL) for `/thumbs?src=`. */
  cover?: string;
}

export interface ProjectPreview {
  entries: ProjectPreviewEntry[];
  /** Every material entry, including ones whose target is missing. */
  itemCount: number;
  checklist: ProjectProgress;
  nextStep: ProjectNextStep | null;
}

/** Material entries in document order, flattened across `###` sections. */
export function materialRefs(sections: MaterialSection[]): MaterialRef[] {
  return sections.flatMap((s) => s.lines.filter((l): l is MaterialEntry => l.kind === 'item').map((l) => ({ ...l, section: s.name })));
}

export function checklistProgress(items: ChecklistItem[]): ProjectProgress {
  return { done: items.filter((i) => i.done).length, total: items.length };
}

/** First open question, else the first unchecked checklist item, else null. */
export function nextStep(model: Pick<ProjectModel, 'questions' | 'checklist'>): ProjectNextStep | null {
  const q = model.questions.find((x) => x.trim());
  if (q) return { kind: 'question', text: q.trim() };
  const c = model.checklist.find((x) => !x.done && x.text.trim());
  if (c) return { kind: 'checklist', text: c.text.trim() };
  return null;
}

export function projectDigest(body: string): ProjectDigest {
  const model = parseProject(body.replace(/\r\n?/g, '\n'));
  return { entries: materialRefs(model.material), checklist: checklistProgress(model.checklist), nextStep: nextStep(model) };
}

/** The image to show for an item in a preview: its cover, else an image or PDF attachment. */
export function itemThumb(item: Pick<ItemSummary, 'type' | 'cover' | 'attachment'>): string | undefined {
  return item.cover ?? (item.type === 'image' || item.type === 'pdf' ? item.attachment : undefined);
}

/**
 * Build a project's preview from its body. `resolve` maps a material target to
 * the item it links to (undefined when missing). The first `limit` resolvable
 * entries become preview sheets; missing targets still count in `itemCount`.
 */
export function projectPreview(body: string, resolve: (target: string) => ItemSummary | undefined, opts: { limit?: number } = {}): ProjectPreview {
  const limit = opts.limit ?? 2;
  const digest = projectDigest(body);
  const entries: ProjectPreviewEntry[] = [];
  const seen = new Set<string>();
  for (const e of digest.entries) {
    if (entries.length >= limit) break;
    const item = resolve(e.target);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    entries.push({
      id: item.id,
      slug: item.slug,
      title: item.title,
      type: item.type,
      section: e.section,
      why: e.context ?? item.why,
      excerpt: item.excerpt,
      cover: itemThumb(item),
    });
  }
  return { entries, itemCount: digest.entries.length, checklist: digest.checklist, nextStep: digest.nextStep };
}
