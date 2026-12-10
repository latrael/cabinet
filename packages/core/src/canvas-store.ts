import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import {
  CANVAS_EXTENSION,
  CANVAS_FOLDER,
  CanvasValidationError,
  DEFAULT_CANVAS_NAME,
  assertCanvasSlug,
  canvasFileNodes,
  canvasFilePaths,
  canvasName,
  canvasPath,
  canvasPreview,
  canvasSlugFromPath,
  emptyCanvas,
  parseCanvas,
  rewriteCanvasFilePaths,
  rewriteCanvasLinks,
  serializeCanvasChecked,
  validateCanvas,
  type CanvasDetail,
  type CanvasDocument,
  type CanvasEventData,
  type CanvasFileRef,
  type CanvasMeta,
  type CanvasSummary,
  type ItemCanvasRef,
} from './canvas.ts';
import type { AutoCommitter } from './git.ts';
import { sha1, slugify } from './ids.ts';
import type { LibraryIndex } from './index-db.ts';
import type { Author, LibraryEvent } from './types.ts';

/** Thrown by `save` when the file changed since `baseHash`. Carries the current version. */
export class CanvasConflictError extends Error {
  current: CanvasDetail;
  constructor(current: CanvasDetail) {
    super('The canvas changed on disk since you opened it');
    this.name = 'CanvasConflictError';
    this.current = current;
  }
}

export class CanvasNotFoundError extends Error {
  constructor(slug: string) {
    super(`Not found: canvas ${slug}`);
    this.name = 'CanvasNotFoundError';
  }
}

/** What the store needs from the library that owns it. */
export interface CanvasStoreHost {
  readonly root: string;
  /** The library's committer; null when git is off. Read on every write because it is set after the library opens. */
  git(): AutoCommitter | null;
  readonly index: LibraryIndex;
  emitEvent(e: LibraryEvent): void;
  /** Persisted flag store (`.cabinet/state.sqlite` kv). */
  getState(key: string): string | undefined;
  setState(key: string, value: string): void;
}

export interface SaveCanvasResult {
  canvas: CanvasDetail;
  /** Ids of edges dropped because one of their nodes does not exist. */
  droppedEdges: string[];
}

const SEEDED_KEY = 'canvases.seeded';

function isoFromMtime(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Named canvases stored as JSON Canvas files in `canvases/<slug>.canvas`. Every write is
 * validated, written atomically, tracked in git under its author and announced as a
 * `LibraryEvent` with `kind: 'canvas'`. Reach it as `library.canvases`.
 */
export class CanvasStore {
  private host: CanvasStoreHost;
  /** sha1 of each canvas file as last written or seen by us, keyed by library-relative path. Lets the watcher ignore our own writes. */
  private known = new Map<string, string>();
  /**
   * Which canvases show which library files: each canvas's name and the `file` node ids per
   * path, plus the reverse map from path to canvas slugs. Built by `scan` (on open) and kept
   * current by every write, delete and watcher event, so `forItem` never reads canvas files.
   */
  private shown = new Map<string, { name: string; files: Map<string, string[]> }>();
  private byFile = new Map<string, Set<string>>();

  constructor(host: CanvasStoreHost) {
    this.host = host;
  }

  // ------------------------------------------------------------------ paths

  private get dir(): string {
    return join(this.host.root, CANVAS_FOLDER);
  }

  private abs(slug: string): string {
    assertCanvasSlug(slug);
    const p = resolve(this.host.root, canvasPath(slug));
    if (!p.startsWith(this.dir + sep)) throw new CanvasValidationError('unsafe_path', `Not a valid canvas name: ${JSON.stringify(slug)}`);
    return p;
  }

  private slugs(): string[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    return names
      .filter((n) => n.toLowerCase().endsWith(CANVAS_EXTENSION) && !n.startsWith('.'))
      .map((n) => n.slice(0, -CANVAS_EXTENSION.length))
      .filter((s) => s && statSync(join(this.dir, s + CANVAS_EXTENSION), { throwIfNoEntry: false })?.isFile())
      .sort();
  }

  exists(slug: string): boolean {
    try {
      return existsSync(this.abs(slug));
    } catch {
      return false;
    }
  }

  /** A slug for `name` that no canvas uses yet (`main`, `main-2`, …). */
  uniqueSlug(name: string, ignore?: string): string {
    const base = slugify(name);
    let slug = base;
    let n = 2;
    while (slug !== ignore && existsSync(join(this.dir, slug + CANVAS_EXTENSION))) slug = `${base}-${n++}`;
    return slug;
  }

  /**
   * Remember the hashes of the files on disk so the watcher can tell our writes from external
   * ones, and rebuild the index of which items each canvas shows.
   */
  scan() {
    this.known.clear();
    this.shown.clear();
    this.byFile.clear();
    for (const slug of this.slugs()) {
      let text: string;
      try {
        text = readFileSync(this.abs(slug), 'utf8');
      } catch {
        continue; // unreadable: treat as unknown
      }
      this.known.set(canvasPath(slug), sha1(text));
      this.indexText(slug, text);
    }
  }

  // ------------------------------------------------------------------ item → canvases index

  private unindex(slug: string) {
    const entry = this.shown.get(slug);
    if (!entry) return;
    this.shown.delete(slug);
    for (const path of entry.files.keys()) {
      const slugs = this.byFile.get(path);
      slugs?.delete(slug);
      if (slugs && !slugs.size) this.byFile.delete(path);
    }
  }

  private indexDoc(slug: string, doc: CanvasDocument) {
    this.unindex(slug);
    const files = canvasFileNodes(doc);
    this.shown.set(slug, { name: canvasName(doc, slug), files });
    for (const path of files.keys()) {
      let slugs = this.byFile.get(path);
      if (!slugs) this.byFile.set(path, (slugs = new Set()));
      slugs.add(slug);
    }
  }

  /** Index a canvas from its file text. A file that does not parse shows nothing. */
  private indexText(slug: string, text: string) {
    try {
      this.indexDoc(slug, parseCanvas(text).doc);
    } catch {
      this.unindex(slug);
    }
  }

  /** The canvases that show the library file at `path` (an item's `.md` path), sorted by name. */
  forItem(path: string): ItemCanvasRef[] {
    const out: ItemCanvasRef[] = [];
    for (const slug of this.byFile.get(path) ?? []) {
      const entry = this.shown.get(slug);
      const nodeIds = entry?.files.get(path);
      if (entry && nodeIds?.length) out.push({ slug, name: entry.name, path: canvasPath(slug), nodeIds: [...nodeIds] });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.slug.localeCompare(b.slug));
  }

  // ------------------------------------------------------------------ reads

  private readText(slug: string): { text: string; mtime: number } {
    const abs = this.abs(slug);
    let text: string;
    let mtime: number;
    try {
      text = readFileSync(abs, 'utf8');
      mtime = statSync(abs).mtimeMs;
    } catch {
      throw new CanvasNotFoundError(slug);
    }
    return { text, mtime };
  }

  private meta(slug: string, doc: CanvasDocument, text: string, mtime: number): CanvasMeta {
    return { slug, name: canvasName(doc, slug), path: canvasPath(slug), updated: isoFromMtime(mtime), hash: sha1(text) };
  }

  /** Summaries of the items every `file` node points at, keyed by path. */
  fileRefs(doc: CanvasDocument): Record<string, CanvasFileRef> {
    const out: Record<string, CanvasFileRef> = {};
    const paths = canvasFilePaths(doc);
    const ids = new Map<string, string>();
    for (const p of paths) {
      const id = this.host.index.idForPath(p);
      if (id) ids.set(p, id);
    }
    const summaries = new Map(this.host.index.getSummaries([...ids.values()]).map((s) => [s.id, s]));
    for (const path of paths) {
      const s = ids.has(path) ? summaries.get(ids.get(path)!) : undefined;
      if (!s) {
        // Paths were checked by validation (relative, no `..`), so this stays inside the library.
        out[path] = { path, missing: true, exists: existsSync(join(this.host.root, path)) };
        continue;
      }
      out[path] = {
        path,
        missing: false,
        id: s.id,
        slug: s.slug,
        type: s.type,
        title: s.title,
        status: s.status,
        updated: s.updated,
        why: s.why,
        excerpt: s.excerpt,
        cover: s.cover,
        attachment: s.attachment,
        url: s.url,
        site: s.site,
      };
    }
    return out;
  }

  /** The canvas document, its hash and summaries of the items it shows. */
  get(slug: string): CanvasDetail {
    const { text, mtime } = this.readText(slug);
    const { doc } = parseCanvas(text);
    return { ...this.meta(slug, doc, text, mtime), doc, items: this.fileRefs(doc) };
  }

  /**
   * Every canvas, sorted by name. Files that cannot be parsed are left out of the list.
   * The first call on a library with no canvases creates "Main" (once per library state).
   */
  list(opts: { seed?: boolean; author?: Author } = {}): CanvasSummary[] {
    let slugs = this.slugs();
    if (opts.seed !== false && !slugs.length && this.host.getState(SEEDED_KEY) !== '1') {
      this.host.setState(SEEDED_KEY, '1');
      this.create(DEFAULT_CANVAS_NAME, opts.author ?? 'you');
      slugs = this.slugs();
    } else if (slugs.length && this.host.getState(SEEDED_KEY) !== '1') {
      this.host.setState(SEEDED_KEY, '1');
    }
    const out: CanvasSummary[] = [];
    for (const slug of slugs) {
      try {
        const { text, mtime } = this.readText(slug);
        const { doc } = parseCanvas(text);
        const m = this.meta(slug, doc, text, mtime);
        out.push({ slug, name: m.name, path: m.path, updated: m.updated, nodeCount: doc.nodes.length, edgeCount: doc.edges.length, preview: canvasPreview(doc) });
      } catch {
        /* malformed file: skip it rather than fail the whole list */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.slug.localeCompare(b.slug));
  }

  // ------------------------------------------------------------------ writes

  /** Write a canvas file atomically. `doc` is the document `text` was serialised from, for the index. */
  private write(slug: string, text: string, doc: CanvasDocument) {
    const abs = this.abs(slug);
    mkdirSync(dirname(abs), { recursive: true });
    const tmp = join(dirname(abs), `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
    writeFileSync(tmp, text);
    renameSync(tmp, abs);
    this.known.set(canvasPath(slug), sha1(text));
    this.indexDoc(slug, doc);
  }

  private announce(data: CanvasEventData, author: Author | undefined, origin: 'app' | 'disk' = 'app') {
    const e: LibraryEvent = { kind: 'canvas', path: canvasPath(data.slug), origin, data };
    if (data.oldSlug) e.oldPath = canvasPath(data.oldSlug);
    if (author) e.author = author;
    this.host.emitEvent(e);
  }

  /** Create a canvas. The slug comes from the name and gets a suffix when taken. */
  create(name: string, author: Author = 'you', doc: CanvasDocument = emptyCanvas()): CanvasDetail {
    const clean = name.trim() || 'Untitled canvas';
    const { doc: valid } = validateCanvas(doc);
    const slug = this.uniqueSlug(clean);
    valid.cabinetName = clean;
    const text = serializeCanvasChecked(valid);
    this.write(slug, text, valid);
    this.host.git()?.track(canvasPath(slug), author, `add canvas “${clean}”`);
    this.announce({ change: 'created', slug }, author);
    return this.get(slug);
  }

  /**
   * Save a whole document. With `baseHash`, refuses (CanvasConflictError) when the file changed
   * since. `cabinetName` is kept from the file; use `rename` to change it. `message` replaces the
   * default commit note (`edit canvas “Name”`).
   */
  save(slug: string, input: unknown, opts: { baseHash?: string; message?: string } = {}, author: Author = 'you'): SaveCanvasResult {
    const { text: currentText, mtime } = this.readText(slug);
    if (opts.baseHash && opts.baseHash !== sha1(currentText)) {
      throw new CanvasConflictError(this.get(slug));
    }
    const { doc, droppedEdges } = validateCanvas(input);
    let currentName: string | undefined;
    try {
      currentName = parseCanvas(currentText).doc.cabinetName;
    } catch {
      currentName = undefined; // the file on disk is broken; the new document replaces it
    }
    delete doc.cabinetName;
    if (currentName !== undefined) doc.cabinetName = currentName;
    const text = serializeCanvasChecked(doc);
    if (text === currentText) {
      return { canvas: { ...this.meta(slug, doc, text, mtime), doc, items: this.fileRefs(doc) }, droppedEdges };
    }
    this.write(slug, text, doc);
    this.host.git()?.track(canvasPath(slug), author, opts.message ?? `edit canvas “${canvasName(doc, slug)}”`);
    this.announce({ change: 'updated', slug }, author);
    return { canvas: this.get(slug), droppedEdges };
  }

  /** Rename a canvas and move its file to the new slug. */
  rename(slug: string, newName: string, author: Author = 'you'): CanvasDetail {
    const clean = newName.trim();
    if (!clean) throw new CanvasValidationError('invalid', 'A canvas needs a name');
    const { text } = this.readText(slug);
    const { doc } = parseCanvas(text);
    const oldName = canvasName(doc, slug);
    const next = this.uniqueSlug(clean, slug);
    doc.cabinetName = clean;
    const out = serializeCanvasChecked(doc);
    if (next === slug) {
      if (out === text) return this.get(slug);
      this.write(slug, out, doc);
      this.host.git()?.track(canvasPath(slug), author, `rename canvas “${oldName}” → “${clean}”`);
      this.announce({ change: 'updated', slug }, author);
      return this.get(slug);
    }
    this.write(next, out, doc);
    unlinkSync(this.abs(slug));
    this.known.delete(canvasPath(slug));
    this.unindex(slug);
    this.host.git()?.track(canvasPath(slug), author);
    this.host.git()?.track(canvasPath(next), author, `rename canvas “${oldName}” → “${clean}”`);
    this.announce({ change: 'renamed', slug: next, oldSlug: slug }, author);
    return this.get(next);
  }

  /** Copy a canvas under a new name (default "<name> copy"). */
  duplicate(slug: string, author: Author = 'you', name?: string): CanvasDetail {
    const { text } = this.readText(slug);
    const { doc } = parseCanvas(text);
    const copyName = name?.trim() || `${canvasName(doc, slug)} copy`;
    return this.create(copyName, author, doc);
  }

  /** Delete a canvas file. It stays recoverable from git history. */
  delete(slug: string, author: Author = 'you') {
    const { text } = this.readText(slug);
    let name = slug;
    try {
      name = canvasName(parseCanvas(text).doc, slug);
    } catch {
      /* broken file: delete it anyway */
    }
    unlinkSync(this.abs(slug));
    this.known.delete(canvasPath(slug));
    this.unindex(slug);
    this.host.git()?.track(canvasPath(slug), author, `delete canvas “${name}”`);
    this.announce({ change: 'deleted', slug }, author);
  }

  /**
   * Point every `file` node at `from` to `to` in every canvas (used when an item is renamed),
   * and with `links`, every `[[link]]` in a text card that names the item's old slug or title.
   * Returns the slugs of the canvases that changed. Broken canvas files are left alone.
   */
  rewriteFilePaths(from: string, to: string, author: Author = 'you', links?: { from: string[]; to: string }): string[] {
    const changed: string[] = [];
    for (const slug of this.slugs()) {
      try {
        const { text } = this.readText(slug);
        // cheap pre-check
        if (!text.includes(JSON.stringify(from).slice(1, -1)) && !(links && text.includes('[['))) continue;
        const { doc } = parseCanvas(text);
        const count = rewriteCanvasFilePaths(doc, from, to) + (links ? rewriteCanvasLinks(doc, links.from, links.to) : 0);
        if (!count) continue;
        this.write(slug, serializeCanvasChecked(doc), doc);
        this.host.git()?.track(canvasPath(slug), author, `update canvas “${canvasName(doc, slug)}” for ${to}`);
        this.announce({ change: 'updated', slug }, author);
        changed.push(slug);
      } catch {
        /* unreadable or invalid canvas: skip */
      }
    }
    return changed;
  }

  // ------------------------------------------------------------------ watcher

  /** Handle a watcher event for `canvases/*.canvas`. Ignores our own writes. */
  onDiskChange(type: 'add' | 'change' | 'unlink', rel: string) {
    const slug = canvasSlugFromPath(rel);
    if (slug === null) return;
    if (type === 'unlink') {
      if (existsSync(join(this.host.root, rel))) return;
      if (!this.known.has(rel)) return; // already handled (our own delete or rename)
      this.known.delete(rel);
      this.unindex(slug);
      this.host.git()?.track(rel, 'you', `delete canvas ${slug} (external)`);
      this.announce({ change: 'deleted', slug }, undefined, 'disk');
      return;
    }
    let text: string;
    try {
      text = readFileSync(join(this.host.root, rel), 'utf8');
    } catch {
      return;
    }
    const hash = sha1(text);
    const before = this.known.get(rel);
    if (before === hash) return; // our own write, or no real change
    this.known.set(rel, hash);
    let name = slug;
    try {
      const { doc } = parseCanvas(text);
      name = canvasName(doc, slug);
      this.indexDoc(slug, doc);
    } catch {
      this.unindex(slug); // still announce it: the page shows the parse error
    }
    this.host.git()?.track(rel, 'you', `${before ? 'edit' : 'add'} canvas “${name}” (external)`);
    this.announce({ change: before ? 'updated' : 'created', slug }, undefined, 'disk');
  }
}
