import { EventEmitter } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  unwatchFile,
  watchFile,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { agentsMd, libraryGitignore, PAST_AGENTS_MD } from './agents-md.ts';
import { CANVAS_FOLDER, isCanvasPath } from './canvas.ts';
import { CanvasStore } from './canvas-store.ts';
import { defaultConfig, loadConfig, saveConfig, type LibraryConfig } from './config.ts';
import { serializeMarkdown, setSection, getSection, parseMarkdown, replaceBody } from './format.ts';
import { AutoCommitter } from './git.ts';
import { newId, nowIso, safeFileName, sha1, slugify } from './ids.ts';
import { LibraryIndex, type ListQuery } from './index-db.ts';
import { buildRecord, itemFromText } from './item.ts';
import { linkKey, rewriteFolderLinks, rewriteLinks } from './links.ts';
import { cleanFolderName, compareNames, folderKey, folderName, folderOfPath, isInFolder, NOTES_ROOT, parentFolder, type NotesTree } from './notes.ts';
import { addEntry, parseMaterial, writeMaterial } from './project.ts';
import { DAILY_FOLDER, dayRange, dayTitle, isDay, addDays, dayOf } from './days.ts';
import { cleanKinds, DAY_KIND, DEFAULT_KINDS, groupField, kindIdOf, kindMatch, kindOf, suggestKind, type Kind } from './kinds.ts';
import { cleanLayout, defaultLayout, isLayout, parseRef, type Layout } from './layout.ts';
import { appendTask, changeTask, type TaskChange } from './tasks.ts';
import { StateStore } from './state.ts';
import { folderForType, isSourceType, ITEM_TYPES, type Author, type Frontmatter, type Item, type ItemSummary, type ItemType, type LibraryEvent, type Status, type Task } from './types.ts';
import { isLibraryMarkdown, LibraryWatcher, type WatchEvent } from './watcher.ts';

export class ConflictError extends Error {
  current: Item;
  constructor(current: Item) {
    super('The file changed on disk since you opened it');
    this.current = current;
    this.name = 'ConflictError';
  }
}

/** Kinds or the layout were changed by someone else since they were read. */
export class StaleError extends Error {
  constructor(what: string) {
    super(`${what} changed somewhere else since you opened it`);
    this.name = 'StaleError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`Not found: ${what}`);
    this.name = 'NotFoundError';
  }
}

/** A task with the item it is written in. */
export type TaskView = Task & { item: ItemSummary };

/** What happened on a day, and what is due then. */
export interface DayView {
  day: string;
  note: ItemSummary | null;
  made: ItemSummary[];
  changed: ItemSummary[];
  due: TaskView[];
}

const KINDS_FILE = '.cabinet/kinds.json';
const LAYOUT_FILE = '.cabinet/layout.json';

/** Every text in the frontmatter that may hold `[[links]]`, rewritten: `why` and the fields. Null when nothing changed. */
function rewriteFields(frontmatter: Record<string, unknown>, rewrite: (text: string) => { text: string; count: number }): Record<string, unknown> | null {
  let count = 0;
  const one = (v: unknown) => {
    if (typeof v !== 'string' || !v.includes('[[')) return v;
    const r = rewrite(v);
    count += r.count;
    return r.text;
  };
  const out = Object.fromEntries(Object.entries(frontmatter).map(([k, v]) => [k, Array.isArray(v) ? v.map(one) : one(v)]));
  return count ? out : null;
}

export interface LibraryOptions {
  watch?: boolean;
  git?: boolean;
  debounceMs?: number;
  indexPath?: string; // override (tests)
}

export interface CreateInput {
  type: ItemType;
  title?: string;
  body?: string;
  why?: string;
  tags?: string[];
  collections?: string[];
  status?: Status;
  slug?: string;
  /** For notes: the folder under `notes/` (created if missing). */
  folder?: string;
  frontmatter?: Partial<Frontmatter>;
  captured_via?: string;
  id?: string;
  created?: string;
}

export interface UpdateInput {
  frontmatter?: Partial<Frontmatter> & Record<string, unknown>;
  body?: string;
  baseHash?: string;
  /** Rename the file to match a changed title (default: only when the slug was derived from the old title). */
  renameFile?: boolean;
}

/** Item types a canvas may write `[[links]]` into: the owner's own writing, never saved sources. */
export const CANVAS_LINK_TYPES: ReadonlySet<string> = new Set(['note', 'project', 'collection']);
/** The section of a note that canvases which link notes keep up to date. Hand edits there are replaced. */
export const CANVAS_LINKS_HEADING = 'Canvas links';

export const CONTENT_FOLDERS = ['notes', 'sources', 'projects', 'collections'];

export function normalizeTag(t: string): string {
  return t
    .trim()
    .replace(/^#/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_\-/]/gu, '');
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

/** Folder names that differ only in case, or in how an accent is stored, are the same folder. */
const sameName = (path: string) => path.normalize('NFC').toLowerCase();
const findFolder = (all: string[], path: string) => all.find((f) => f === path) ?? all.find((f) => sameName(f) === sameName(path));

export class Library extends EventEmitter {
  readonly root: string;
  config: LibraryConfig;
  index: LibraryIndex;
  state: StateStore;
  git: AutoCommitter | null = null;
  /** Named canvases in `canvases/<slug>.canvas` (JSON Canvas). */
  readonly canvases: CanvasStore;
  private watcher: LibraryWatcher | null = null;
  private closed = false;

  private constructor(root: string, opts: LibraryOptions) {
    super();
    this.setMaxListeners(100);
    this.root = resolve(root);
    this.config = loadConfig(this.root);
    this.index = new LibraryIndex(opts.indexPath ?? join(this.root, '.cabinet', 'index.sqlite'));
    this.state = new StateStore(join(this.root, '.cabinet', 'state.sqlite'));
    this.canvases = new CanvasStore({
      root: this.root,
      git: () => this.git,
      index: this.index,
      emitEvent: (e) => this.emitEvent(e),
      getState: (key) => this.state.get(key),
      setState: (key, value) => this.state.set(key, value),
      syncCanvasLinks: (paths, author) => this.syncCanvasLinks(paths, author),
      deleted: (slug, author) => this.unpin((ref) => ref === `canvas:${slug}`, author),
      renamed: (from, to, author) => this.followName('canvas', (name) => (name === from ? to : name), author),
    });
  }

  /** Create the library folder structure if missing. Idempotent. */
  static initStructure(root: string, name = 'Cabinet') {
    mkdirSync(root, { recursive: true });
    for (const f of [...CONTENT_FOLDERS, CANVAS_FOLDER, 'attachments', '.cabinet']) mkdirSync(join(root, f), { recursive: true });
    if (!existsSync(join(root, '.cabinet', 'config.json'))) saveConfig(root, defaultConfig(name));
    if (!existsSync(join(root, 'AGENTS.md'))) writeFileSync(join(root, 'AGENTS.md'), agentsMd());
    if (!existsSync(join(root, '.gitignore'))) writeFileSync(join(root, '.gitignore'), libraryGitignore());
  }

  static async open(root: string, opts: LibraryOptions = {}): Promise<Library> {
    Library.initStructure(root);
    const lib = new Library(root, opts);
    const gitEnabled = opts.git ?? lib.config.git.autoCommit;
    if (gitEnabled) {
      await AutoCommitter.ensureRepo(lib.root);
      lib.git = new AutoCommitter(lib.root, {
        enabled: true,
        debounceMs: opts.debounceMs ?? lib.config.git.debounceMs,
        remote: lib.config.git.remote,
        push: lib.config.git.push,
        onError: (e) => lib.emit('error-log', e),
        onCommit: (info) => lib.emit('commit', info),
      });
    }
    lib.sync();
    lib.canvases.scan();
    if (opts.git !== false) lib.refreshAgentsMd();
    if (opts.watch) {
      // What changed while Cabinet was closed goes into the history too, before anything can touch it.
      const docs = [KINDS_FILE, LAYOUT_FILE];
      const changed = ((await lib.git?.changedFiles(docs)) ?? []).filter((p) => isLibraryMarkdown(p) || docs.includes(p));
      for (const p of changed) lib.git!.track(p, 'you', 'changes made outside Cabinet');
      if (changed.length) void lib.git!.flush(); // a commit of its own
      lib.watcher = new LibraryWatcher(lib.root, (e) => lib.onWatch(e));
      await lib.watcher.start();
      lib.watchDocs();
    }
    return lib;
  }

  /** An AGENTS.md from an older Cabinet makes way for the new one. One that somebody changed is theirs and stays. */
  private refreshAgentsMd() {
    const now = agentsMd();
    const text = readFileSync(this.abs('AGENTS.md'), 'utf8');
    if (text !== now) {
      const hash = sha1(text);
      if (hash !== this.state.get('agentsMd') && !PAST_AGENTS_MD.has(hash)) return;
      this.writeAtomic('AGENTS.md', now);
      this.git?.track('AGENTS.md', 'cabinet', 'update AGENTS.md');
    }
    this.state.set('agentsMd', sha1(now));
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.emit('closed');
    for (const rel of this.seenDocs.keys()) unwatchFile(this.abs(rel));
    await this.watcher?.stop();
    await this.git?.close();
    this.index.close();
    this.state.close();
  }

  saveConfig(cfg: LibraryConfig) {
    this.config = cfg;
    saveConfig(this.root, cfg);
    this.git?.setOptions({ remote: cfg.git.remote, push: cfg.git.push, debounceMs: cfg.git.debounceMs });
    this.git?.track('.cabinet/config.json', 'you', 'update settings');
  }

  private emitEvent(e: LibraryEvent) {
    this.emit('event', e);
  }

  // ------------------------------------------------------------------ paths

  abs(rel: string): string {
    const p = resolve(this.root, rel);
    if (p !== this.root && !p.startsWith(this.root + sep)) throw new Error(`Path escapes library: ${rel}`);
    return p;
  }

  listMarkdownFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = join(dir, e.name);
        const rel = toPosix(relative(this.root, full));
        if (e.isDirectory()) {
          if (['attachments', 'node_modules'].includes(e.name) && !rel.includes('/')) continue;
          walk(full);
        } else if (e.isFile() && isLibraryMarkdown(rel)) out.push(rel);
      }
    };
    walk(this.root);
    return out.sort();
  }

  // ------------------------------------------------------------------ indexing

  private indexFile(rel: string): Item | null {
    const abs = this.abs(rel);
    let text: string;
    let mtime = 0;
    try {
      text = readFileSync(abs, 'utf8');
      mtime = statSync(abs).mtimeMs;
    } catch {
      return null;
    }
    const rec = buildRecord(rel, text, mtime);
    this.index.upsert(rec, mtime);
    return rec.item;
  }

  /** Bring the index in line with the files on disk (incremental). */
  sync(): { added: number; updated: number; removed: number } {
    const files = this.listMarkdownFiles();
    const known = this.index.fileState();
    let added = 0;
    let updated = 0;
    let removed = 0;
    this.index.transaction(() => {
      for (const rel of files) {
        const k = known.get(rel);
        known.delete(rel);
        const abs = this.abs(rel);
        const mtime = statSync(abs).mtimeMs;
        if (k && k.mtime === mtime) continue;
        const text = readFileSync(abs, 'utf8');
        if (k && k.hash === sha1(text)) continue;
        this.index.upsert(buildRecord(rel, text, mtime), mtime);
        if (k) updated++;
        else added++;
      }
      for (const [path, v] of known) {
        // A file that moved while Cabinet was closed is already indexed under its new path.
        if (this.index.pathForId(v.id) !== path) continue;
        this.index.remove(v.id);
        removed++;
      }
    });
    return { added, updated, removed };
  }

  /** Drop the index and rebuild it from the files. */
  rebuild(): { items: number; ms: number } {
    const t = performance.now();
    const files = this.listMarkdownFiles();
    this.index.transaction(() => {
      this.index.clear();
      for (const rel of files) {
        const abs = this.abs(rel);
        const text = readFileSync(abs, 'utf8');
        const mtime = statSync(abs).mtimeMs;
        this.index.upsert(buildRecord(rel, text, mtime), mtime);
      }
    });
    const res = { items: files.length, ms: Math.round(performance.now() - t) };
    this.emitEvent({ kind: 'rebuilt', origin: 'app', data: res });
    return res;
  }

  private onWatch(e: WatchEvent) {
    if (this.closed) return;
    try {
      if (isCanvasPath(e.path)) {
        this.canvases.onDiskChange(e.type, e.path);
        return;
      }
      if (e.type === 'unlink') {
        const id = this.index.idForPath(e.path);
        if (!id) return;
        if (existsSync(this.abs(e.path))) return;
        this.index.remove(id);
        this.git?.track(e.path, 'you', `delete ${e.path} (external)`);
        this.emitEvent({ kind: 'deleted', id, path: e.path, origin: 'disk' });
        return;
      }
      const abs = this.abs(e.path);
      if (!existsSync(abs)) return;
      const text = readFileSync(abs, 'utf8');
      const known = this.index.fileState().get(e.path);
      if (known && known.hash === sha1(text)) return; // our own write, or no real change
      const item = this.indexFile(e.path);
      if (!item) return;
      this.git?.track(e.path, 'you', `edit “${item.title}” (external)`);
      this.emitEvent({ kind: known ? 'updated' : 'created', id: item.id, path: e.path, origin: 'disk' });
    } catch (err) {
      this.emit('error-log', err);
    }
  }

  // ------------------------------------------------------------------ reads

  read(id: string): Item {
    const path = this.index.pathForId(id);
    if (!path) throw new NotFoundError(id);
    return this.readPath(path);
  }

  readPath(rel: string): Item {
    const abs = this.abs(rel);
    if (!existsSync(abs)) throw new NotFoundError(rel);
    const text = readFileSync(abs, 'utf8');
    return itemFromText(rel, text, statSync(abs).mtimeMs);
  }

  /** Look up by id, slug, title or alias. */
  find(ref: string): Item | null {
    const id = this.index.getSummary(ref) ? ref : this.index.resolve(ref);
    if (!id) return null;
    try {
      return this.read(id);
    } catch {
      return null;
    }
  }

  rawText(id: string): string {
    const path = this.index.pathForId(id);
    if (!path) throw new NotFoundError(id);
    return readFileSync(this.abs(path), 'utf8');
  }

  // ------------------------------------------------------------------ writes

  private writeAtomic(rel: string, text: string) {
    const abs = this.abs(rel);
    mkdirSync(dirname(abs), { recursive: true });
    const tmp = join(dirname(abs), `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
    writeFileSync(tmp, text);
    renameSync(tmp, abs);
  }

  /** A name no other item has. With `folder`, also not the name of any file there, indexed or not. */
  uniqueSlug(base: string, ignoreId?: string, folder?: string): string {
    const own = ignoreId ? this.index.pathForId(ignoreId) : undefined;
    const folders = [...new Set([...CONTENT_FOLDERS, ...(folder ? [folder] : [])])];
    let slug = slugify(base);
    let n = 2;
    const taken = (s: string) => {
      if (!this.index.slugExists(s)) return false;
      if (ignoreId) {
        const id = this.index.resolve(s);
        if (id === ignoreId) return false;
      }
      return true;
    };
    const root = slug;
    while (taken(slug) || folders.some((f) => existsSync(this.abs(`${f}/${slug}.md`)) && !(own && this.sameFile(own, `${f}/${slug}.md`)))) {
      slug = `${root}-${n++}`;
    }
    return slug;
  }

  /** One file under two spellings, on a disk that ignores case. */
  private sameFile(a: string, b: string): boolean {
    const [x, y] = [a, b].map((p) => statSync(this.abs(p), { throwIfNoEntry: false }));
    return !!x && !!y && x.ino === y.ino && x.dev === y.dev;
  }

  create(input: CreateInput, author: Author = 'you'): Item {
    const now = nowIso();
    const title = (input.title ?? '').trim() || 'Untitled';
    const sub = input.type === 'note' ? this.placeFolder(input.folder) : '';
    const dir = [folderForType(input.type), sub].filter(Boolean).join('/');
    // A day's note is called after the day, also when something else was saved under that name.
    const day = input.type === 'note' && input.frontmatter?.kind === DAY_KIND && isDay(input.slug) && !existsSync(this.abs(`${dir}/${input.slug}.md`)) ? input.slug : undefined;
    const rel = `${dir}/${day ?? this.uniqueSlug(input.slug ?? title, undefined, dir)}.md`;
    const fm: Record<string, unknown> = {
      id: input.id ?? newId(),
      type: input.type,
      title,
      status: input.status ?? (['note', 'project', 'collection'].includes(input.type) ? 'library' : 'inbox'),
      created: input.created ?? now,
      updated: input.created ?? now,
      why: input.why?.trim() || undefined,
      tags: input.tags?.map(normalizeTag).filter(Boolean),
      collections: input.collections?.filter(Boolean),
      captured_via: input.captured_via,
      ...(input.frontmatter ?? {}),
    };
    const text = serializeMarkdown(fm, input.body ?? '');
    this.writeAtomic(rel, text);
    const item = this.indexFile(rel)!;
    this.git?.track(rel, author, `add ${input.type} “${title}”`);
    this.emitEvent({ kind: 'created', id: item.id, path: rel, origin: 'app', author });
    return item;
  }

  update(id: string, patch: UpdateInput, author: Author = 'you', note?: string): Item {
    const path = this.index.pathForId(id);
    if (!path) throw new NotFoundError(id);
    const abs = this.abs(path);
    if (!existsSync(abs)) throw new NotFoundError(path);
    const currentText = readFileSync(abs, 'utf8');
    const current = itemFromText(path, currentText);
    if (patch.baseHash && patch.baseHash !== current.hash) throw new ConflictError(current);

    const { frontmatter: rawFm } = parseMarkdown(currentText);
    const fm: Record<string, unknown> = { ...rawFm, id: current.id, type: current.type, title: current.title, created: current.created };
    if (patch.frontmatter) {
      for (const [k, v] of Object.entries(patch.frontmatter)) {
        if (k === 'id' || k === 'created') continue;
        fm[k] = v === null ? undefined : v;
      }
    }
    if (Array.isArray(fm.tags)) fm.tags = [...new Set((fm.tags as string[]).map(normalizeTag).filter(Boolean))];
    fm.updated = nowIso();
    const body = patch.body ?? current.body;
    const text = serializeMarkdown(fm, body);
    if (text === currentText) return current;

    const newTitle = String(fm.title ?? current.title);
    const titleChanged = newTitle !== current.title;
    const shouldRename = titleChanged && (patch.renameFile ?? slugify(current.title) === current.slug);
    const links = shouldRename ? this.linksTo(current) : undefined; // while the old title still finds it

    this.writeAtomic(path, text);
    let item = this.indexFile(path)!;
    this.git?.track(path, author, note ?? `edit “${item.title}”`);
    this.emitEvent({ kind: 'updated', id: item.id, path, origin: 'app', author });
    if (shouldRename) item = this.rename(id, newTitle, author, links);
    return item;
  }

  /** The names that lead to this item (another item can have the same title), and the items that use them. */
  private linksTo(item: Item): { names: string[]; sources: string[] } {
    return {
      names: [item.slug, item.title].filter((n) => this.index.resolve(n) === item.id),
      sources: [...new Set(this.index.backlinks(item.id).map((b) => b.sourceId))],
    };
  }

  /** Rename an item's file to a new slug and rewrite every link that points at it. */
  rename(id: string, newName: string, author: Author = 'you', links?: { names: string[]; sources: string[] }): Item {
    const oldPath = this.index.pathForId(id);
    if (!oldPath) throw new NotFoundError(id);
    const item = this.readPath(oldPath);
    const dir = oldPath.slice(0, oldPath.lastIndexOf('/'));
    const slug = this.uniqueSlug(newName, id, dir);
    if (slug === item.slug) return item;
    const newPath = `${dir}/${slug}.md`;
    const { names: oldKeys, sources } = links ?? this.linksTo(item);
    renameSync(this.abs(oldPath), this.abs(newPath));
    this.index.remove(id);
    this.indexFile(newPath);
    this.git?.track(oldPath, author);
    this.git?.track(newPath, author, `rename “${item.title}” → ${slug}`);
    // The note itself too: it can link to its own headings by name.
    for (const src of [...sources, id]) {
      const srcPath = this.index.pathForId(src);
      if (!srcPath) continue;
      const text = readFileSync(this.abs(srcPath), 'utf8');
      const { frontmatter, body } = parseMarkdown(text);
      const r1 = rewriteLinks(body, oldKeys, slug);
      const fm = rewriteFields(frontmatter, (t) => rewriteLinks(t, oldKeys, slug));
      if (!r1.count && !fm) continue;
      this.writeAtomic(srcPath, fm ? serializeMarkdown(fm, r1.text) : replaceBody(text, r1.text));
      this.indexFile(srcPath);
      this.git?.track(srcPath, author, `update links to ${slug}`);
      this.emitEvent({ kind: 'updated', id: src, path: srcPath, origin: 'app', author });
    }
    this.emitEvent({ kind: 'renamed', id, path: newPath, oldPath, origin: 'app', author });
    this.canvases.rewriteFilePaths(oldPath, newPath, author, { from: oldKeys, to: slug });
    return this.readPath(newPath);
  }

  /**
   * Delete an item so that it can be brought back: it is committed first, exactly as it is, or
   * copied to `.cabinet/trash` when git history is off. Nothing is deleted if that fails.
   */
  async remove(id: string, author: Author = 'you') {
    for (;;) {
      const path = this.index.pathForId(id);
      if (!path) throw new NotFoundError(id);
      const item = this.readPath(path);
      const att = item.frontmatter.attachment;
      const files = [path, ...(typeof att === 'string' && att.startsWith('attachments/') && existsSync(this.abs(att)) ? [att] : [])];
      if (this.git) {
        if (!(await this.git.snapshot(files, `keep “${item.title}” before deleting it`))) throw new Error('Cabinet couldn’t save this to its history first, so nothing was deleted');
        if (this.index.pathForId(id) !== path || this.readPath(path).hash !== item.hash) continue; // edited while git ran
      } else {
        const trash = join(this.root, '.cabinet', 'trash');
        mkdirSync(trash, { recursive: true });
        for (const f of files) copyFileSync(this.abs(f), join(trash, `${Date.now()}-${folderName(f)}`));
      }
      return this.delete(id, author);
    }
  }

  /** Delete an item right away. Use `remove` unless the caller already made sure it can be recovered. */
  delete(id: string, author: Author = 'you') {
    const path = this.index.pathForId(id);
    if (!path) throw new NotFoundError(id);
    const item = this.readPath(path);
    unlinkSync(this.abs(path));
    const att = item.frontmatter.attachment;
    if (typeof att === 'string' && att.startsWith('attachments/') && existsSync(this.abs(att))) {
      rmSync(this.abs(att));
      this.git?.track(att, author);
    }
    this.index.remove(id);
    this.git?.track(path, author, `delete “${item.title}”`);
    this.emitEvent({ kind: 'deleted', id, path, origin: 'app', author });
    this.canvases.itemRemoved(path, author);
    this.unpin((ref) => ref === `item:${id}`, author);
  }

  // ------------------------------------------------------------------ note folders

  /** Every folder under `notes/`, relative to it, empty ones included. */
  noteFolders(): string[] {
    const out: string[] = [];
    const walk = (rel: string) => {
      let entries;
      try {
        entries = readdirSync(join(this.root, NOTES_ROOT, rel), { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || ['attachments', 'node_modules'].includes(e.name)) continue;
        const path = rel ? `${rel}/${e.name}` : e.name;
        out.push(path);
        walk(path);
      }
    };
    walk('');
    return out.sort(compareNames);
  }

  notesTree(): NotesTree {
    const { items } = this.index.list({ type: 'note', status: ['inbox', 'library'], limit: 100_000, sort: 'title' });
    return {
      folders: this.noteFolders(),
      notes: items.map((i) => ({ id: i.id, slug: i.slug, title: i.title, folder: folderOfPath(i.path), updated: i.updated, created: i.created, kind: i.kind })),
    };
  }

  /**
   * Where a new note or folder goes. Folders that exist are used as they are spelled on disk
   * (`econ` finds `Econ`), so one folder never becomes two; only new names are cleaned.
   */
  private placeFolder(path: string | undefined | null): string {
    const all = this.noteFolders();
    let out = '';
    for (const part of (path ?? '').split('/').filter((p) => p.trim())) {
      const at = (name: string) => (out ? `${out}/${name}` : name);
      out = findFolder(all, at(part)) ?? findFolder(all, at(cleanFolderName(part))) ?? at(cleanFolderName(part));
    }
    return out;
  }

  /** An existing folder, by its exact name first: `C#` and `C` are two folders. */
  private requireFolder(path: string): string {
    const found = findFolder(this.noteFolders(), path.replace(/^\/+|\/+$/g, ''));
    if (!found) throw new NotFoundError(`folder “${path}”`);
    return found;
  }

  /** What deleting a folder would delete: its notes (archived ones are not in the tree) and any other files. */
  folderContents(path: string): { notes: number; archived: number; files: number } {
    const folder = this.requireFolder(path);
    const items = this.itemsIn(folder);
    return {
      notes: items.length,
      archived: items.filter((i) => this.index.getSummary(i.id)?.status === 'archived').length,
      files: this.folderFiles(folder).filter((f) => !folderName(f).startsWith('.')).length - items.length,
    };
  }

  /** Every file in a note folder, relative to the library root. */
  private folderFiles(folder: string): string[] {
    const base = join(this.root, NOTES_ROOT, folder);
    return readdirSync(base, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => toPosix(relative(this.root, join(e.parentPath, e.name))));
  }

  private itemsIn(folder: string): Array<{ id: string; path: string }> {
    const prefix = `${NOTES_ROOT}/${folder}/`;
    return [...this.index.fileState()].filter(([path]) => path.startsWith(prefix)).map(([path, v]) => ({ id: v.id, path }));
  }

  /** A file without an `id` gets one derived from its path: write it down before the path changes. */
  private pinId(path: string) {
    const text = readFileSync(this.abs(path), 'utf8');
    const { frontmatter, body } = parseMarkdown(text);
    if (frontmatter.id) return;
    const item = itemFromText(path, text, statSync(this.abs(path)).mtimeMs);
    this.writeAtomic(path, serializeMarkdown({ ...frontmatter, id: item.id, type: item.type, title: item.title, created: item.created, updated: item.updated }, body));
  }

  createFolder(path: string, author: Author = 'you'): string {
    const clean = this.placeFolder(path);
    if (!clean) throw new Error('Give the folder a name');
    const abs = join(this.root, NOTES_ROOT, clean);
    if (existsSync(abs)) throw new Error(`There is already a folder called “${folderName(clean)}” here`);
    mkdirSync(abs, { recursive: true });
    // Git does not keep empty folders: this file makes the folder survive a clone or a backup.
    const keep = `${NOTES_ROOT}/${clean}/.gitkeep`;
    writeFileSync(this.abs(keep), '');
    this.git?.track(keep, author, `add folder “${clean}”`);
    this.emitEvent({ kind: 'folders', path: clean, origin: 'app', author });
    return clean;
  }

  /** Rename or move a folder with everything in it. Links to its notes keep working; `[[folder/]]` links are rewritten. */
  renameFolder(from: string, to: string, author: Author = 'you'): string {
    const old = this.requireFolder(from);
    const wanted = to.replace(/^[/\s]+|[/\s]+$/g, '');
    const parent = this.placeFolder(parentFolder(wanted));
    // Moved without a new name, it keeps the one it has, whatever that is.
    const name = folderName(wanted) === folderName(old) ? folderName(old) : cleanFolderName(folderName(wanted));
    const next = parent ? `${parent}/${name}` : name;
    if (next === old) return old;
    if (sameName(next) !== sameName(old)) {
      if (isInFolder(sameName(next), sameName(old))) throw new Error('A folder can’t be moved into itself');
      if (existsSync(join(this.root, NOTES_ROOT, next)) || findFolder(this.noteFolders(), next)) throw new Error(`There is already a folder called “${folderName(next)}” there`);
    }
    const items = this.itemsIn(old);
    for (const i of items) this.pinId(i.path);
    const files = this.folderFiles(old);
    const moved = (p: string) => `${NOTES_ROOT}/${next}/${p.slice(`${NOTES_ROOT}/${old}/`.length)}`;
    mkdirSync(dirname(join(this.root, NOTES_ROOT, next)), { recursive: true });
    renameSync(join(this.root, NOTES_ROOT, old), join(this.root, NOTES_ROOT, next));
    this.index.transaction(() => {
      for (const i of items) this.index.remove(i.id);
      for (const i of items) this.indexFile(moved(i.path));
    });
    for (const f of files) {
      this.git?.track(f, author);
      this.git?.track(moved(f), author, `rename folder “${old}” → “${next}”`);
    }
    for (const i of items) {
      this.emitEvent({ kind: 'renamed', id: i.id, path: moved(i.path), oldPath: i.path, origin: 'app', author });
      this.canvases.rewriteFilePaths(i.path, moved(i.path), author);
    }
    for (const id of this.index.sourcesLinkingUnder(folderKey(old))) {
      const path = this.index.pathForId(id);
      if (!path) continue;
      const text = readFileSync(this.abs(path), 'utf8');
      const { frontmatter, body } = parseMarkdown(text);
      const b = rewriteFolderLinks(body, old, next);
      const fm = rewriteFields(frontmatter, (t) => rewriteFolderLinks(t, old, next));
      if (!b.count && !fm) continue;
      this.writeAtomic(path, fm ? serializeMarkdown(fm, b.text) : replaceBody(text, b.text));
      this.indexFile(path);
      this.git?.track(path, author, `update links to “${next}”`);
      this.emitEvent({ kind: 'updated', id, path, origin: 'app', author });
    }
    const within = (name: string) => isInFolder(sameName(name), sameName(old));
    this.followName('folder', (name) => (within(name) ? [next, ...name.split('/').slice(old.split('/').length)].join('/') : name), author);
    this.emitEvent({ kind: 'folders', path: next, oldPath: old, origin: 'app', author });
    return next;
  }

  /**
   * Delete a folder and every note in it. The files are committed first, so git history has them
   * exactly as they were; without git the folder goes to `.cabinet/trash` instead.
   */
  async deleteFolder(path: string, author: Author = 'you'): Promise<{ deleted: number }> {
    const folder = this.requireFolder(path);
    const visible = () => this.folderFiles(folder).filter((f) => !folderName(f).startsWith('.'));
    const before = visible();
    if (this.git && before.length && !(await this.git.snapshot(before, `keep “${folder}” before deleting it`))) {
      throw new Error('Cabinet couldn’t save these notes to its history first, so nothing was deleted');
    }
    // Something may have been written while git ran: that is not in the snapshot.
    if (this.git && visible().some((f) => !before.includes(f))) throw new Error('A note was added to this folder just now. Try again.');
    const items = this.itemsIn(folder);
    const files = this.folderFiles(folder);
    const abs = join(this.root, NOTES_ROOT, folder);
    if (this.git) rmSync(abs, { recursive: true });
    else {
      const trash = join(this.root, '.cabinet', 'trash');
      mkdirSync(trash, { recursive: true });
      renameSync(abs, join(trash, `${Date.now()}-${folderName(folder)}`));
    }
    for (const f of files) this.git?.track(f, author, `delete folder “${folder}”`);
    for (const i of items) {
      this.index.remove(i.id);
      this.emitEvent({ kind: 'deleted', id: i.id, path: i.path, origin: 'app', author });
      this.canvases.itemRemoved(i.path, author);
    }
    const gone = new Set(items.map((i) => `item:${i.id}`));
    this.unpin((ref) => gone.has(ref) || ref === `folder:${folder}` || ref.startsWith(`folder:${folder}/`), author);
    this.emitEvent({ kind: 'folders', path: folder, origin: 'app', author });
    return { deleted: items.length };
  }

  /** Move a note to another folder (`''` is the top level). Its name, id and the links to it stay the same. */
  moveNote(id: string, folder: string, author: Author = 'you'): Item {
    const item = this.read(id);
    if (item.type !== 'note') throw new Error('Only notes live in folders');
    const dest = this.placeFolder(folder);
    const to = [NOTES_ROOT, dest, `${item.slug}.md`].filter(Boolean).join('/');
    if (to === item.path) return item;
    if (existsSync(this.abs(to))) throw new Error(`There is already a file called ${item.slug}.md in that folder`);
    this.pinId(item.path);
    mkdirSync(dirname(this.abs(to)), { recursive: true });
    renameSync(this.abs(item.path), this.abs(to));
    this.index.remove(id);
    const moved = this.indexFile(to)!;
    this.git?.track(item.path, author);
    this.git?.track(to, author, `move “${item.title}” to ${dest ? `“${dest}”` : 'the top level'}`);
    this.emitEvent({ kind: 'renamed', id: moved.id, path: to, oldPath: item.path, origin: 'app', author });
    this.canvases.rewriteFilePaths(item.path, to, author);
    return moved;
  }

  /** Store a file under attachments/YYYY/MM/<id>-<name>. Returns the library-relative path. */
  saveAttachment(data: Uint8Array, name: string, author: Author = 'you', date = new Date()): string {
    const y = String(date.getUTCFullYear());
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const rel = `attachments/${y}/${m}/${newId().slice(-10).toLowerCase()}-${safeFileName(name)}`;
    const abs = this.abs(rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    this.git?.track(rel, author);
    return rel;
  }

  /** Add `[[target]]` to the source item's `## Related` list (idempotent). */
  linkItems(fromId: string, toId: string, author: Author = 'you', note?: string): Item {
    const from = this.read(fromId);
    const to = this.read(toId);
    const existing = getSection(from.body, 'Related') ?? '';
    const already = this.index.outgoing(fromId).some((l) => l.targetId === toId);
    if (already) return from;
    const line = `- [[${to.slug}]]${note ? ': ' + note : ''}`;
    const body = setSection(from.body, 'Related', existing ? existing + '\n' + line : line, { before: ['Content', 'Timestamps'] });
    return this.update(fromId, { body }, author, `link “${from.title}” → “${to.title}”`);
  }

  /**
   * The `## Canvas links` lines an item should have: one `- [[target]]: label` per arrow on a
   * canvas that links notes (#48). A link is written into the note the arrow starts from, or
   * into the other end when the start is a source or not an item. Empty when none.
   */
  canvasLinkLines(path: string): string[] {
    const id = this.index.idForPath(path);
    const self = id ? this.index.getSummary(id) : undefined;
    if (!self || !CANVAS_LINK_TYPES.has(self.type)) return [];
    const at = (p: string) => {
      const otherId = this.index.idForPath(p);
      return otherId ? this.index.getSummary(otherId) : undefined;
    };
    const lines: string[] = [];
    for (const l of this.canvases.linksFor(path)) {
      const ends = [at(l.from), at(l.to)];
      if (!ends[0] || !ends[1]) continue;
      const dirs: Array<[number, number]> = [];
      if (l.forward) dirs.push([0, 1]);
      if (l.back) dirs.push([1, 0]);
      for (const [a, b] of dirs) {
        const writer = CANVAS_LINK_TYPES.has(ends[a]!.type) ? a : CANVAS_LINK_TYPES.has(ends[b]!.type) ? b : -1;
        if (writer < 0 || ends[writer]!.id !== self.id) continue;
        const other = ends[writer === a ? b : a]!;
        // Two items can share a slug (a note and a collection, say): then link by id, which always resolves.
        const ref = this.index.resolve(other.slug) === other.id ? other.slug : `${other.id}|${other.title.replace(/[|[\]]/g, ' ').trim()}`;
        const line = `- [[${ref}]]${l.label ? ': ' + l.label : ''}`;
        if (!lines.includes(line)) lines.push(line);
      }
    }
    return lines;
  }

  /** Rewrite the `## Canvas links` section of the items at `paths` (see `canvasLinkLines`). */
  syncCanvasLinks(paths: string[], author: Author = 'you') {
    for (const path of new Set(paths)) {
      const id = this.index.idForPath(path);
      if (!id || !existsSync(this.abs(path))) continue;
      try {
        const item = this.read(id);
        if (!CANVAS_LINK_TYPES.has(item.type)) continue;
        const lines = this.canvasLinkLines(path);
        const current = getSection(item.body, CANVAS_LINKS_HEADING);
        const next = lines.length ? lines.join('\n') : undefined;
        if (current === next) continue;
        const body = setSection(item.body, CANVAS_LINKS_HEADING, next ?? null, { before: ['Content', 'Timestamps'] });
        this.update(id, { body }, author, `update canvas links in “${item.title}”`);
      } catch (e) {
        this.emit('error-log', e);
      }
    }
  }

  // ------------------------------------------------------------------ kinds and layout

  private docs = new Map<string, { stamp: string; hash: string; value: unknown; wrong?: string }>();

  /**
   * A JSON file in `.cabinet`, read again when it changed on disk. `null` when it isn't there or can't be used: then
   * `wrong` says why, and nothing is saved over it.
   */
  private readDoc(rel: string): { value: unknown; hash: string; wrong?: string } {
    const st = statSync(this.abs(rel), { throwIfNoEntry: false });
    if (!st) return { value: null, hash: '' };
    const stamp = `${st.mtimeMs}:${st.size}`;
    const known = this.docs.get(rel);
    if (known?.stamp === stamp) return known;
    const text = readFileSync(this.abs(rel), 'utf8');
    let value: unknown = null;
    let wrong: string | undefined;
    try {
      value = JSON.parse(text);
      if (rel === KINDS_FILE) cleanKinds((value as { kinds?: unknown } | null)?.kinds, ITEM_TYPES);
      else if (!isLayout(value)) throw new Error('Home must be a list of columns, and the pins a list');
    } catch (e) {
      value = null;
      wrong = (e as Error).message;
      this.emit('error-log', new Error(`${rel} has a mistake in it, so Cabinet uses its own until it is fixed: ${wrong}`));
    }
    const doc = { stamp, hash: sha1(text), value, wrong };
    this.docs.set(rel, doc);
    return doc;
  }

  private writeDoc(rel: string, value: unknown, what: string, note: string, kind: 'kinds' | 'layout', author: Author, baseHash?: string) {
    const { hash, wrong } = this.readDoc(rel);
    if (wrong) throw new Error(`${what} can’t be saved: ${rel} has a mistake in it (${wrong}). Fix the file or delete it first.`);
    if (baseHash !== undefined && baseHash !== hash) throw new StaleError(what);
    this.writeAtomic(rel, JSON.stringify(value, null, 2) + '\n');
    this.docs.delete(rel);
    if (this.seenDocs.has(rel)) this.seenDocs.set(rel, this.readDoc(rel).hash);
    this.git?.track(rel, author, note);
    this.emitEvent({ kind, path: rel, origin: 'app', author });
  }

  /** The JSON files in `.cabinet` that are watched, each with its hash when it was last written or noticed. */
  private seenDocs = new Map<string, string>();

  /** Kinds and Home also change outside this process: by hand, or by an agent that runs its own Cabinet. */
  private watchDocs() {
    for (const [rel, kind] of [[KINDS_FILE, 'kinds'], [LAYOUT_FILE, 'layout']] as const) {
      this.seenDocs.set(rel, this.readDoc(rel).hash);
      watchFile(this.abs(rel), { interval: 1000, persistent: false }, () => {
        const { hash } = this.readDoc(rel);
        if (this.closed || hash === this.seenDocs.get(rel)) return;
        this.seenDocs.set(rel, hash);
        this.git?.track(rel, 'you', `change ${rel} (external)`);
        this.emitEvent({ kind, path: rel, origin: 'disk' });
      });
    }
  }

  /** The kinds items can be of: Cabinet's own until the owner changes them. */
  kinds(): Kind[] {
    return this.kindsDoc().kinds;
  }

  kindsDoc(): { kinds: Kind[]; hash: string } {
    const { value, hash } = this.readDoc(KINDS_FILE);
    return { kinds: value ? cleanKinds((value as { kinds: unknown }).kinds, ITEM_TYPES) : DEFAULT_KINDS, hash };
  }

  saveKinds(kinds: unknown, author: Author = 'you', baseHash?: string): Kind[] {
    const clean = cleanKinds(kinds, ITEM_TYPES);
    this.writeDoc(KINDS_FILE, { ...(this.readDoc(KINDS_FILE).value as object | null), kinds: clean }, 'Your kinds', 'change kinds', 'kinds', author, baseHash);
    return clean;
  }

  /** How many items there are of each kind, archived ones left out. */
  kindCounts(): Record<string, number> {
    const kinds = this.kinds();
    const out: Record<string, number> = Object.fromEntries(kinds.map((k) => [k.id, 0]));
    for (const c of this.index.kindCounts()) out[kindIdOf({ kind: c.kind ?? undefined, type: c.type as ItemType }, kinds)] += c.count;
    return out;
  }

  /** Items of a kind, or none when there is no such kind. */
  ofKind(id: string, q: Omit<ListQuery, 'kind'> = {}): { items: ItemSummary[]; total: number } {
    const kinds = this.kinds();
    if (!kinds.some((k) => k.id === id)) return { items: [], total: 0 };
    return this.index.list({ status: ['inbox', 'library'], sort: 'updated', limit: 2000, ...q, kind: kindMatch(id, kinds, ITEM_TYPES) });
  }

  private kindRefusals(): Set<string> {
    return new Set(JSON.parse(this.state.get('kindRefused') ?? '[]') as string[]);
  }

  /** Items that look like they are of a kind but don't say so, by kind. */
  kindSuggestions(): Record<string, ItemSummary[]> {
    const kinds = this.kinds();
    const no = this.kindRefusals();
    const out: Record<string, ItemSummary[]> = {};
    for (const i of this.index.list({ status: ['inbox', 'library'], limit: 100_000, sort: 'updated' }).items) {
      const kind = no.has(i.id) ? null : suggestKind(i, kinds);
      if (kind) (out[kind] ??= []).push(i);
    }
    return out;
  }

  /** Not what Cabinet thought it was: don't suggest it again. */
  refuseKind(ids: string[]) {
    this.state.set('kindRefused', JSON.stringify([...new Set([...this.kindRefusals(), ...ids])]));
    this.emitEvent({ kind: 'kinds', origin: 'app' });
  }

  layoutDoc(): { layout: Layout; hash: string } {
    const { value, hash } = this.readDoc(LAYOUT_FILE);
    return { layout: value ? cleanLayout(value) : defaultLayout(), hash };
  }

  /** Save Home, the pins or both. Refs to items may name a slug; they are kept by id. */
  saveLayout(patch: Partial<Layout>, author: Author = 'you', baseHash?: string, note = 'arrange Home'): Layout {
    const byId = (ref: string) => {
      const r = parseRef(ref);
      const id = r?.type === 'item' ? (this.index.getSummary(r.value)?.id ?? this.index.resolve(r.value)) : null;
      return id ? `item:${id}` : ref;
    };
    const next = cleanLayout({ ...this.layoutDoc().layout, ...patch });
    next.pins = [...new Set(next.pins.map(byId))];
    for (const b of next.home.flatMap((c) => c.blocks)) {
      if (b.items) b.items = [...new Set(b.items.map(byId))];
      if (b.item) b.item = byId(b.item);
    }
    this.writeDoc(LAYOUT_FILE, next, 'Home', note, 'layout', author, baseHash);
    return next;
  }

  /** A folder or a canvas is called something else now: what Home, the pins and the kinds say of it follows. */
  private followName(type: 'folder' | 'canvas', rename: (name: string) => string, author: Author) {
    const ref = (r: string) => (r.startsWith(`${type}:`) ? `${type}:${rename(r.slice(type.length + 1))}` : r);
    try {
      const { layout } = this.layoutDoc();
      const next = structuredClone(layout);
      next.pins = next.pins.map(ref);
      for (const b of next.home.flatMap((c) => c.blocks)) {
        if (b.items) b.items = b.items.map(ref);
        if (type === 'canvas' && typeof b.canvas === 'string') b.canvas = rename(b.canvas);
      }
      if (!isDeepStrictEqual(next, layout)) this.saveLayout(next, author, undefined, `follow a renamed ${type}`);
      if (type === 'canvas') return;
      const kinds = this.kinds();
      const filed = kinds.map((k) => (k.folder ? { ...k, folder: rename(k.folder) } : k));
      if (!isDeepStrictEqual(filed, kinds)) this.saveKinds(filed, author);
    } catch (e) {
      this.emit('error-log', e); // the file has a mistake in it: the rename itself is done
    }
  }

  /** It is gone, so its pin goes too. */
  private unpin(gone: (ref: string) => boolean, author: Author) {
    try {
      const { pins } = this.layoutDoc().layout;
      if (pins.some(gone)) this.saveLayout({ pins: pins.filter((p) => !gone(p)) }, author, undefined, 'unpin what was deleted');
    } catch (e) {
      this.emit('error-log', e); // the file has a mistake in it
    }
  }

  /** The items that are pinned, and the daily notes of pinned days. */
  pinnedIds(): Set<string> {
    const out = new Set<string>();
    for (const ref of this.layoutDoc().layout.pins) {
      const r = parseRef(ref);
      const id = r?.type === 'item' ? r.value : r?.type === 'day' ? this.dayNote(r.value)?.id : undefined;
      if (id) out.add(id);
    }
    return out;
  }

  // ------------------------------------------------------------------ days

  /** The daily note for a day, if it was written. */
  dayNote(day: string): ItemSummary | null {
    return isDay(day) ? (this.dayNotes(day, day).get(day) ?? null) : null;
  }

  /** The daily notes from one day to another, by day. Of two for a day, the one in the folder for them. */
  private dayNotes(from: string, to: string): Map<string, ItemSummary> {
    const folder = sameName(this.dayFolder());
    const out = new Map<string, ItemSummary>();
    for (const note of this.index.dayNotes(from, to)) if (!out.has(note.slug) || sameName(folderOfPath(note.path)) === folder) out.set(note.slug, note);
    return out;
  }

  private dayFolder(): string {
    return this.kinds().find((k) => k.id === DAY_KIND)?.folder ?? DAILY_FOLDER;
  }

  /** The daily note for a day, made when there is none yet. */
  ensureDay(day: string, author: Author = 'you', body = ''): Item {
    if (!isDay(day)) throw new Error('Give the day as YYYY-MM-DD');
    const found = this.dayNote(day);
    if (found) return this.read(found.id);
    return this.create({ type: 'note', title: dayTitle(day), slug: day, folder: this.dayFolder(), body, frontmatter: { kind: DAY_KIND, date: day } }, author);
  }

  /** Each day from `from` to `to`: its note, what was made and changed, and what is due. Days with nothing are left out. */
  days(from: string, to: string, tz?: string): DayView[] {
    if (!isDay(from) || !isDay(to) || from > to) throw new Error('Give days as YYYY-MM-DD');
    const range = dayRange(from, to, tz);
    const kinds = this.kinds();
    const out = new Map<string, DayView>();
    const at = (day: string) => {
      if (!out.has(day)) out.set(day, { day, note: null, made: [], changed: [], due: [] });
      return out.get(day)!;
    };
    const isDayNote = (i: ItemSummary) => kindIdOf(i, kinds) === DAY_KIND;
    const all = { status: ['inbox', 'library'], limit: 5000 } satisfies ListQuery;
    for (const [day, note] of this.dayNotes(from, to)) at(day).note = note;
    for (const i of this.index.list({ ...all, sort: 'created', created: range }).items) if (!isDayNote(i)) at(dayOf(i.created, tz)).made.push(i);
    for (const i of this.index.list({ ...all, sort: 'updated', updated: range }).items) {
      if (!isDayNote(i) && dayOf(i.updated, tz) !== dayOf(i.created, tz)) at(dayOf(i.updated, tz)).changed.push(i);
    }
    for (const t of this.withItems(this.index.tasks({ dueFrom: from, dueBy: to }))) if (t.due!.length === 10) at(t.due!).due.push(t);
    // What isn't a time can't be put on a day.
    return [...out.values()].filter((d) => d.day >= from && d.day <= to).sort((a, b) => a.day.localeCompare(b.day));
  }

  // ------------------------------------------------------------------ tasks

  private withItems(tasks: Task[]): TaskView[] {
    const items = new Map(this.index.getSummaries([...new Set(tasks.map((t) => t.itemId))]).map((i) => [i.id, i]));
    return tasks.flatMap((t) => (items.has(t.itemId) ? [{ ...t, item: items.get(t.itemId)! }] : []));
  }

  /** Every open task, and the ones ticked off in notes changed in the last two weeks. */
  tasks(now = new Date()): TaskView[] {
    const recent = new Date(now.getTime() - 14 * 86_400_000).toISOString();
    const all = [...this.index.tasks({ done: false }), ...this.index.tasks({ done: true, since: recent })];
    return this.withItems(all.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')));
  }

  /**
   * What to do next: what is due within a week, then what was jotted down in the last two weeks of
   * daily notes, then the first open task of everything under way, most recently touched first.
   */
  onDeck(limit = 6, now = new Date(), tz?: string): TaskView[] {
    const today = dayOf(now, tz);
    const soon = addDays(today, 7);
    const since = addDays(today, -14);
    const kinds = this.kinds();
    const open = this.withItems(this.index.tasks({ done: false }));
    const isDaily = (t: TaskView) => kindIdOf(t.item, kinds) === DAY_KIND;
    const underWay = (t: TaskView) => {
      const group = groupField(kindOf(t.item, kinds));
      return !!group && t.item.fields?.[group.id] === group.options?.[0]?.name;
    };
    const firsts = (list: TaskView[]) => {
      const seen = new Set<string>();
      return list.filter((t) => !seen.has(t.itemId) && seen.add(t.itemId));
    };
    const undated = open.filter((t) => !t.due);
    const order = [
      ...open.filter((t) => t.due && t.due <= soon),
      ...undated.filter((t) => isDaily(t) && t.item.slug >= since).sort((a, b) => b.item.slug.localeCompare(a.item.slug)),
      ...firsts(undated.filter((t) => !isDaily(t) && underWay(t))),
      ...firsts(undated.filter((t) => !isDaily(t) && !underWay(t))),
    ];
    return [...new Set(order)].slice(0, limit);
  }

  /** Add a task to an item, or to a day's note when given a day. */
  addTask(where: { itemId: string } | { day: string }, text: string, due?: string, author: Author = 'you', done = false): Item {
    if (!text.trim()) throw new Error('Write what there is to do');
    const item = 'itemId' in where ? this.read(where.itemId) : this.ensureDay(where.day, author);
    return this.update(item.id, { body: appendTask(item.body, text, due, { done, saved: isSourceType(item.type) }) }, author, `add a task to “${item.title}”`);
  }

  /** Tick a task off, reword it or date it. */
  changeTask(task: Pick<Task, 'itemId' | 'line' | 'text'>, change: TaskChange, author: Author = 'you'): Item {
    const item = this.read(task.itemId);
    const body = changeTask(item.body, task, change, isSourceType(item.type));
    if (body === null) throw new NotFoundError(`task “${task.text}” in “${item.title}”`);
    return this.update(item.id, { body }, author, `${change.done === undefined ? 'change' : change.done ? 'finish' : 'reopen'} “${task.text}”`);
  }

  /** Reference an item from a project's Material (never duplicates content). */
  addToProject(projectId: string, itemId: string, opts: { section?: string; context?: string } = {}, author: Author = 'you'): Item {
    const project = this.read(projectId);
    if (project.type !== 'project') throw new Error('Not a project');
    const target = this.read(itemId);
    const sections = parseMaterial(getSection(project.body, 'Material') ?? '');
    const next = addEntry(sections, target.slug, { section: opts.section, context: opts.context });
    const body = writeMaterial(project.body, next);
    return this.update(projectId, { body }, author, `add “${target.title}” to project “${project.title}”`);
  }

  /** Items whose slug/title/alias keys collide with `ref`. */
  resolveLink(ref: string): string | null {
    return this.index.resolve(ref);
  }

  linkKey = linkKey;
}
