import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictError, NotFoundError } from './library.ts';
import { newId, nowIso } from './ids.ts';
import type { Author } from './types.ts';
import type { Library } from './library.ts';

/**
 * The owner's "how I work" profile: one Markdown file, `profile.md`, at the library root.
 * Agents read the injectable part with `get_profile` and can only suggest edits; the owner
 * accepts or dismisses each suggestion. Every change is a git commit.
 */
export const PROFILE_FILE = 'profile.md';
/** Hard cap on the part of the profile injected into AI threads. */
export const PROFILE_CAP_BYTES = 1500;
/** Sections from this heading on are never injected (they rotate and are optional). */
export const PROFILE_ROTATING_SECTION = "What I'm into right now";

export const PROFILE_TEMPLATE = `# How I work

## Who I am

## How I think and build

## How I like documents and writing

## How I like code and engineering

## How I want AI to work with me

## What I'm into right now
`;

export interface ProfileView {
  exists: boolean;
  /** The whole file. */
  text: string;
  /** sha1 of the file, the base for the next save; empty when there is no file. */
  hash: string;
  /** What `get_profile` serves: at most PROFILE_CAP_BYTES, cut at a section boundary. */
  injected: string;
  injectedBytes: number;
  cap: number;
  words: number;
  /** True when sections were left out of `injected` because of the cap. */
  truncated: boolean;
}

export interface ProfileSuggestion {
  id: string;
  section: string;
  change: string;
  reason: string;
  quote?: string;
  agent: string;
  threadTitle?: string;
  created: string;
  status: 'pending' | 'accepted' | 'dismissed';
}

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

interface Section {
  heading: string; // '' for the part before the first `## `
  text: string; // including its own heading line
}

/** Split on level-2 headings. The first chunk holds the title and anything before the first section. */
export function profileSections(markdown: string): Section[] {
  const out: Section[] = [];
  let cur: Section = { heading: '', text: '' };
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m && !line.startsWith('###')) {
      out.push(cur);
      cur = { heading: m[1].trim(), text: line + '\n' };
    } else cur.text += line + '\n';
  }
  out.push(cur);
  return out.filter((s, i) => i === 0 || s.heading);
}

/** True when a section has nothing under its heading. */
function emptySection(s: Section): boolean {
  return s.text.replace(/^##.*\n/, '').trim() === '';
}

/** Cut at a code point boundary so a multi-byte character is never split. */
function truncateUtf8(text: string, max: number): string {
  let used = 0;
  let end = 0;
  for (const ch of text) {
    const n = bytes(ch);
    if (used + n > max) break;
    used += n;
    end += ch.length;
  }
  return text.slice(0, end);
}

/**
 * The injectable part: the sections above "What I'm into right now", with empty sections and
 * HTML comments dropped, whole sections only, at most `cap` bytes. A first section that alone is
 * over the cap is cut at a character boundary so something is always served.
 */
export function injectableProfile(markdown: string, cap = PROFILE_CAP_BYTES): { text: string; truncated: boolean } {
  const clean = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const all = profileSections(clean);
  const rotating = all.findIndex((s) => s.heading.toLowerCase() === PROFILE_ROTATING_SECTION.toLowerCase());
  const candidates = (rotating === -1 ? all : all.slice(0, rotating)).filter((s, i) => (i === 0 ? s.text.trim() !== '' : !emptySection(s)));
  let text = '';
  let truncated = false;
  for (const s of candidates) {
    const chunk = s.text.replace(/\n{3,}/g, '\n\n').trim() + '\n\n';
    if (bytes(text + chunk) > cap) {
      truncated = true;
      if (!text) text = truncateUtf8(chunk, cap);
      break;
    }
    text += chunk;
  }
  text = text.trim();
  // Only a title and no sections: nothing worth injecting.
  if (candidates.length <= 1 && /^#\s/.test(text) && !text.includes('\n')) text = '';
  return { text, truncated };
}

export function profileView(markdown: string | null): ProfileView {
  const text = markdown ?? '';
  const { text: injected, truncated } = injectableProfile(text);
  return {
    exists: markdown !== null,
    text,
    hash: markdown === null ? '' : sha1(text),
    injected,
    injectedBytes: bytes(injected),
    cap: PROFILE_CAP_BYTES,
    words: (text.replace(/^#+\s.*$/gm, '').match(/\S+/g) ?? []).length,
    truncated,
  };
}

/**
 * Add a change to a section: appended as its own paragraph (or bullet, when the section is a list).
 * A section that does not exist is added before "What I'm into right now" (or at the end).
 */
export function applyProfileChange(markdown: string, section: string, change: string): string {
  const base = markdown.trim() ? markdown : PROFILE_TEMPLATE;
  const sections = profileSections(base);
  const want = section.trim().replace(/^#+\s*/, '');
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let idx = sections.findIndex((s) => s.heading && norm(s.heading) === norm(want));
  if (idx === -1) idx = sections.findIndex((s) => s.heading && (norm(s.heading).includes(norm(want)) || norm(want).includes(norm(s.heading))));
  const line = change.trim();
  if (idx === -1) {
    const rotating = sections.findIndex((s) => s.heading.toLowerCase() === PROFILE_ROTATING_SECTION.toLowerCase());
    const fresh: Section = { heading: want || 'Notes', text: `## ${want || 'Notes'}\n${line}\n\n` };
    if (rotating === -1) sections.push(fresh);
    else sections.splice(rotating, 0, fresh);
  } else {
    const s = sections[idx];
    const body = s.text.replace(/\s+$/, '');
    const lastLine = body.split('\n').pop() ?? '';
    const isList = /^\s*[-*]\s/.test(lastLine);
    const add = isList && !/^\s*[-*]\s/.test(line) ? `- ${line}` : line;
    const joined = emptySection(s) ? `${body}\n${add}` : isList ? `${body}\n${add}` : `${body}\n\n${add}`;
    s.text = joined + '\n\n';
  }
  return (
    sections
      .map((s, i) => (i === 0 ? s.text.replace(/\s+$/, '') + '\n\n' : s.text.replace(/\s+$/, '') + '\n\n'))
      .join('')
      .replace(/^\n+/, '')
      .trimEnd() + '\n'
  );
}

/** Profile storage: the file lives in the library; pending agent suggestions live in state.sqlite. */
export class Profile {
  private lib: Library;

  constructor(lib: Library) {
    this.lib = lib;
    this.lib.state.db.exec(`CREATE TABLE IF NOT EXISTS profile_suggestions (
      id TEXT PRIMARY KEY, section TEXT NOT NULL, change TEXT NOT NULL, reason TEXT NOT NULL, quote TEXT,
      agent TEXT NOT NULL, thread_title TEXT, created TEXT NOT NULL, status TEXT NOT NULL
    )`);
  }

  private get path() {
    return join(this.lib.root, PROFILE_FILE);
  }

  read(): string | null {
    return existsSync(this.path) ? readFileSync(this.path, 'utf8') : null;
  }

  view(): ProfileView {
    return profileView(this.read());
  }

  save(text: string, author: Author, opts: { baseHash?: string; message?: string } = {}): ProfileView {
    const current = this.read();
    if (opts.baseHash !== undefined && current !== null && opts.baseHash !== sha1(current)) {
      throw Object.assign(new ConflictError(profileView(current) as any), { message: 'The profile changed since you opened it' });
    }
    const next = text.replace(/\r\n/g, '\n').trimEnd() + '\n';
    writeFileSync(this.path, next);
    this.lib.git?.track(PROFILE_FILE, author, opts.message ?? 'edit profile');
    this.lib.emit('event', { kind: 'profile', origin: 'app', author });
    return profileView(next);
  }

  suggest(input: { section: string; change: string; reason: string; quote?: string; agent: string; threadTitle?: string }): ProfileSuggestion {
    const section = input.section.trim();
    const change = input.change.trim();
    const reason = input.reason.trim();
    if (!section || !change || !reason) throw new Error('section, change and reason are required');
    if (change.length > 600) throw new Error('Keep a suggested change under 600 characters: one or two sentences.');
    const s: ProfileSuggestion = {
      id: newId(),
      section,
      change,
      reason: reason.slice(0, 400),
      quote: input.quote?.trim().slice(0, 400) || undefined,
      agent: input.agent,
      threadTitle: input.threadTitle?.trim().slice(0, 120) || undefined,
      created: nowIso(),
      status: 'pending',
    };
    const dup = this.suggestions().find((p) => p.section.toLowerCase() === section.toLowerCase() && p.change.toLowerCase() === change.toLowerCase());
    if (dup) return dup;
    this.lib.state.db
      .prepare('INSERT INTO profile_suggestions (id, section, change, reason, quote, agent, thread_title, created, status) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(s.id, s.section, s.change, s.reason, s.quote ?? null, s.agent, s.threadTitle ?? null, s.created, s.status);
    this.lib.emit('event', { kind: 'profile', origin: 'app', author: `agent:${input.agent}` });
    return s;
  }

  suggestions(status: ProfileSuggestion['status'] = 'pending'): ProfileSuggestion[] {
    const rows = this.lib.state.db.prepare('SELECT * FROM profile_suggestions WHERE status = ? ORDER BY created DESC').all(status) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: r.id,
      section: r.section,
      change: r.change,
      reason: r.reason,
      quote: r.quote ?? undefined,
      agent: r.agent,
      threadTitle: r.thread_title ?? undefined,
      created: r.created,
      status: r.status,
    }));
  }

  private get(id: string): ProfileSuggestion {
    const s = [...this.suggestions('pending')].find((x) => x.id === id);
    if (!s) throw new NotFoundError('pending profile suggestion');
    return s;
  }

  accept(id: string, author: Author, edited?: string): ProfileView {
    const s = this.get(id);
    const change = edited?.trim() || s.change;
    const next = applyProfileChange(this.read() ?? '', s.section, change);
    const view = this.save(next, author, { message: `profile: ${s.section} (suggested by ${s.agent})` });
    this.lib.state.db.prepare("UPDATE profile_suggestions SET status = 'accepted', change = ? WHERE id = ?").run(change, id);
    this.lib.emit('event', { kind: 'profile', origin: 'app', author });
    return view;
  }

  dismiss(id: string) {
    this.get(id);
    this.lib.state.db.prepare("UPDATE profile_suggestions SET status = 'dismissed' WHERE id = ?").run(id);
    this.lib.emit('event', { kind: 'profile', origin: 'app' });
  }
}

const profiles = new WeakMap<Library, Profile>();

/** The Profile for an open library (one per library, so a restored library gets a fresh one). */
export function profileFor(lib: Library): Profile {
  let p = profiles.get(lib);
  if (!p) profiles.set(lib, (p = new Profile(lib)));
  return p;
}
