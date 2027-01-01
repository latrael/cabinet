import YAML from 'yaml';
import type { Frontmatter } from './types.ts';

/** Canonical key order when writing frontmatter. Unknown keys follow in their original order. */
export const KEY_ORDER = [
  'id',
  'type',
  'title',
  'status',
  'created',
  'updated',
  'why',
  'tags',
  'collections',
  'aliases',
  'source',
  'captured_via',
  'attachment',
  'cover',
  'extraction',
  'kind',
  'project_status',
  'intent',
  'view',
  'board',
] as const;

const FLOW_KEYS = new Set(['tags', 'collections', 'aliases']);

export interface ParsedFile {
  frontmatter: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
}

/** The closing `---` is a line of its own: `title: Draft ---` does not end the block. */
const FM_RE = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/;

/** Parse a markdown file into frontmatter + body. Tolerant: from bad YAML it keeps every field it can read. */
export function parseMarkdown(text: string): ParsedFile {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = FM_RE.exec(src);
  if (!m) return { frontmatter: {}, body: src, hasFrontmatter: false };
  let fm: unknown;
  try {
    fm = YAML.parse(m[1] ?? '') ?? {};
  } catch {
    fm = recoverFrontmatter(m[1] ?? '');
  }
  if (typeof fm !== 'object' || Array.isArray(fm) || fm === null) fm = {};
  let body = src.slice(m[0].length);
  if (body.startsWith('\n')) body = body.slice(1);
  return { frontmatter: fm as Record<string, unknown>, body, hasFrontmatter: true };
}

/**
 * Fields written by hand are often not quite YAML (`title: Week 1: Supply`). Read them one by one:
 * what does not parse is kept as the text it is, so rewriting the file never drops a field.
 */
function recoverFrontmatter(yaml: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fields: Array<{ key: string; lines: string[] }> = [];
  for (const line of yaml.split('\n')) {
    const key = /^([^\s#:'"{}[\],&*?|>%@`-][^:]*):(?:\s|$)/.exec(line)?.[1];
    if (key) fields.push({ key: key.trim(), lines: [line] });
    else fields.at(-1)?.lines.push(line);
  }
  for (const { key, lines } of fields) {
    const text = lines.join('\n');
    try {
      const v = YAML.parse(text) as Record<string, unknown> | null;
      if (v && typeof v === 'object' && key in v) {
        out[key] = v[key];
        continue;
      }
    } catch {
      /* keep the text */
    }
    out[key] = text.slice(text.indexOf(':') + 1).trim();
  }
  return out;
}

/** The same file with another body. The frontmatter stays exactly as it is written. */
export function replaceBody(text: string, body: string): string {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const head = FM_RE.exec(src)?.[0];
  const b = body.replace(/^\n+/, '');
  return head ? `${head.trimEnd()}\n${b ? '\n' + b : ''}` : body;
}

function clean(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v) => v !== undefined && v !== null);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const c = clean(v);
      if (c !== undefined && c !== '') out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value;
}

/** Order keys canonically, drop empty values. */
export function orderFrontmatter(fm: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string) => {
    const v = clean(fm[k]);
    if (v === undefined) return;
    if (v === '' || (Array.isArray(v) && v.length === 0 && FLOW_KEYS.has(k))) return;
    out[k] = v;
  };
  for (const k of KEY_ORDER) put(k);
  for (const k of Object.keys(fm)) if (!(KEY_ORDER as readonly string[]).includes(k)) put(k);
  return out;
}

export function stringifyFrontmatter(fm: Record<string, unknown>): string {
  const ordered = orderFrontmatter(fm);
  const doc = new YAML.Document(ordered);
  for (const k of FLOW_KEYS) {
    const node = doc.get(k, true) as { flow?: boolean } | undefined;
    if (node && typeof node === 'object') node.flow = true;
  }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** Serialize frontmatter + body. Output always ends with a single newline. */
export function serializeMarkdown(fm: Frontmatter | Record<string, unknown>, body: string): string {
  const yaml = stringifyFrontmatter(fm as Record<string, unknown>);
  let b = body.replace(/\r\n?/g, '\n').replace(/^\n+/, '');
  if (b.length && !b.endsWith('\n')) b += '\n';
  b = b.replace(/\n{3,}$/, '\n');
  return `---\n${yaml}---\n${b.length ? '\n' + b : ''}`;
}

// ---------------------------------------------------------------------------
// Body sections. Level-2 headings split the body. Fenced code is skipped.

export interface Section {
  heading: string; // heading text without ##
  start: number; // offset of the heading line
  bodyStart: number; // offset just after the heading line
  end: number; // offset where the next level-2 heading (or EOF) starts
}

export function splitSections(body: string, level = 2): { preambleEnd: number; sections: Section[] } {
  const sections: Section[] = [];
  const prefix = '#'.repeat(level) + ' ';
  let inFence = false;
  let offset = 0;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && line.startsWith(prefix)) {
      if (sections.length) sections[sections.length - 1].end = offset;
      const next = offset + line.length + (i < lines.length - 1 ? 1 : 0);
      sections.push({ heading: line.slice(prefix.length).trim(), start: offset, bodyStart: next, end: body.length });
    }
    offset += line.length + 1;
  }
  return { preambleEnd: sections.length ? sections[0].start : body.length, sections };
}

export function findSection(body: string, heading: string): Section | undefined {
  const h = heading.toLowerCase();
  return splitSections(body).sections.find((s) => s.heading.toLowerCase() === h);
}

/** Text of a level-2 section without its heading, trimmed. */
export function getSection(body: string, heading: string): string | undefined {
  const s = findSection(body, heading);
  if (!s) return undefined;
  return body.slice(s.bodyStart, s.end).replace(/^\n+/, '').replace(/\s+$/, '');
}

/** The user notes area: everything before the first level-2 heading. */
export function getPreamble(body: string): string {
  return body.slice(0, splitSections(body).preambleEnd).replace(/\s+$/, '');
}

export function setPreamble(body: string, text: string): string {
  const { preambleEnd } = splitSections(body);
  const rest = body.slice(preambleEnd);
  const t = text.replace(/\s+$/, '');
  if (!rest) return t ? t + '\n' : '';
  return (t ? t + '\n\n' : '') + rest;
}

/**
 * Replace (or insert) a level-2 section. `after` lists headings the new section should follow
 * when it doesn't exist yet; otherwise it's appended. Passing `null` text removes the section.
 */
export function setSection(body: string, heading: string, text: string | null, opts: { before?: string[] } = {}): string {
  const s = findSection(body, heading);
  const content = text === null ? '' : `## ${heading}\n${text.replace(/^\n+/, '').replace(/\s+$/, '')}\n`;
  if (s) {
    let after = body.slice(s.end);
    const head = body.slice(0, s.start);
    if (text === null) return (head.replace(/\s+$/, '') + (after ? '\n\n' + after : '\n')).replace(/^\n+/, '');
    if (after) after = '\n' + after;
    return head + content + after;
  }
  if (text === null) return body;
  // Insert before the first of opts.before that exists, else append.
  const { sections, preambleEnd } = splitSections(body);
  const beforeSet = new Set((opts.before ?? []).map((b) => b.toLowerCase()));
  const target = sections.find((x) => beforeSet.has(x.heading.toLowerCase()));
  if (target) {
    return body.slice(0, target.start) + content + '\n' + body.slice(target.start);
  }
  void preambleEnd;
  const trimmed = body.replace(/\s+$/, '');
  return (trimmed ? trimmed + '\n\n' : '') + content;
}

/** Split a source body into user notes and the extracted content. */
export function splitNotesAndContent(body: string): { notes: string; content: string } {
  const content = [getSection(body, 'Content'), getSection(body, 'Timestamps')].filter(Boolean).join('\n\n');
  const { sections, preambleEnd } = splitSections(body);
  const noteParts = [body.slice(0, preambleEnd)];
  for (const s of sections) {
    const h = s.heading.toLowerCase();
    if (h === 'content' || h === 'timestamps') continue;
    noteParts.push(body.slice(s.start, s.end));
  }
  return { notes: noteParts.join('').trim(), content };
}

/** Strip markdown syntax to plain-ish text for snippets and embeddings. */
export function toPlainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[\[([^\]]+)\]\]/g, ' ')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/^[ \t]*>[> \t]*/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+>]\s+/gm, '')
    .replace(/^\s*\[!([\w-]+)[^\]\n]*\][+-]?[ \t]*/gm, '')
    .replace(/==(?=\S)([^\n]*?\S)==/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function shorten(t: string, max: number): string {
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut) + '…';
}

export function excerpt(md: string, max = 220): string {
  return shorten(toPlainText(md), max);
}

/** A link with no label of its own, in text that is about to be shown. */
const BARE_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g;

/** Where a heading ends, and where anything else does, while the Markdown goes. */
const HEAD_END = '\uE001';
const PART_END = '\uE002';
/** Mark where each heading, list item, table row and paragraph ends, so they don't run into each other on one line. */
function markEnds(md: string): string {
  const lines = md.split('\n');
  const bare = (line: string | undefined) => (line ?? '').replace(/^[ \t>]+/, '').trimEnd();
  let code = false;
  return lines
    .map((line, i) => {
      const text = bare(line);
      if (/^(```|~~~)/.test(text)) code = !code;
      if (code || !text || /^(```|~~~|[\s:|-]+$)/.test(text)) return line;
      if (/^(#{1,6}\s|\[![\w-]+[^\]]*\])/.test(text)) return line + HEAD_END;
      if (text.startsWith('|')) return text.split(/(?<!\\)\|/).map((cell) => cell.trim()).filter(Boolean).join(', ') + PART_END;
      return /^($|#{1,6}\s|[-*+]\s|\d+[.)]\s|\||\[!|```|~~~)/.test(bare(lines[i + 1])) ? line + PART_END : line;
    })
    .join('\n');
}
/** A full stop or a colon where a part ended without one, and nothing after the last. */
function closeEnds(text: string): string {
  return text
    .replace(/([^\s\uE001\uE002]+)\s*([\uE001\uE002])\s*(?=(\S)?)/g, (_m, word: string, mark: string, next?: string) => {
      if (!next) return word;
      const closed = /[.!?:;,…]["'”’)]*$/.test(word) && !/\uE000\d+;$/.test(word);
      return word + (closed ? ' ' : mark === HEAD_END ? ': ' : '. ');
    })
    .replace(/[\uE001\uE002]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The opening of a note for a card: on one line, without Markdown and task dates. Links without a label stay
 * as `[[target]]`, because only the index knows what the other note is called (`nameLinks`).
 */
export function opening(md: string, max = 220): string {
  // Each link stands aside as one private use character and its number while the Markdown goes.
  const links: string[] = [];
  const kept = md
    .replace(/(^|[^!])\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?\]\]/g, (_m, before: string, target: string) => `${before}\uE000${links.push(target.trim()) - 1};`)
    .replace(/(^|\s)due:\d{4}-\d\d(?:-\d\d)?(?=$|[\s.,;)])/gm, '$1');
  return shorten(closeEnds(toPlainText(markEnds(kept))), max).replace(/\uE000(\d+);/g, (_m, n: string) => `[[${links[Number(n)]}]]`);
}

/** Put the other note's title where a bare link is. A link to nothing reads as words. */
export function nameLinks(text: string, titleOf: (target: string) => string | undefined): string {
  return text.replace(BARE_LINK, (_m, target: string) => titleOf(target) ?? (/^[\w-]+$/.test(target) && !/^\d{4}-\d\d/.test(target) ? target.replace(/-/g, ' ') : target));
}
