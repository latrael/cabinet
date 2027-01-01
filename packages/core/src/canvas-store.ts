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
  canvasItemLinks,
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
  type CanvasItemLink,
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
  /**
   * Rewrite the `## Canvas links` section of the items at these library paths from the canvases
   * that link notes (#48). Paths that are not items are ignored.
   */
  syncCanvasLinks?(paths: string[], author: Author): void;
  /** A canvas has another slug now. */
  renamed?(from: string, to: string, author: Author): void;
  deleted?(slug: string, author: Author): void;
}

/** An arrow mirrored into notes, with the name of the canvas it is on. */
export interface MirroredLink extends CanvasItemLink {
  canvas: string;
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
  /** Arrows between items on canvases that link notes, by canvas slug. */
  private mirrored = new Map<string, CanvasItemLink[]>();
  /** Item paths whose `## Canvas links` may be out of date; written by `syncLinks`. */
  private linksDirty = new Set<string>();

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
    this.mirrored.clear();
    this.linksDirty.clear();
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
    // Catch up with canvases edited while the app was closed. Notes already up to date are not written.
    this.syncLinks();
  }

  // ------------------------------------------------------------------ item → canvases index

  /** Record the canvas's mirrored arrows and mark the items at both ends of any that changed. */
  private setMirrored(slug: string, links: CanvasItemLink[]) {
    const before = this.mirrored.get(slug) ?? [];
    if (JSON.stringify(before) === JSON.stringify(links)) return;
    if (links.length) this.mirrored.set(slug, links);
    else this.mirrored.delete(slug);
    for (const l of [...before, ...links]) {
      this.linksDirty.add(l.from);
      this.linksDirty.add(l.to);
    }
  }

  /** Bring the notes marked by `setMirrored` or `itemRemoved` up to date. */
  private syncLinks(author: Author = 'you') {
    if (!this.linksDirty.size || !this.host.syncCanvasLinks) return;
    const paths = [...this.linksDirty];
    this.linksDirty.clear();
    this.host.syncCanvasLinks(paths, author);
  }

  /** Arrows on canvases that link notes with an end at `path`, sorted by canvas name. */
  linksFor(path: string): MirroredLink[] {
    const out: MirroredLink[] = [];
    const slugs = [...this.mirrored.keys()].sort((a, b) => (this.shown.get(a)?.name ?? a).localeCompare(this.shown.get(b)?.name ?? b, undefined, { sensitivity: 'base' }) || a.localeCompare(b));
    for (const slug of slugs) {
      const canvas = this.shown.get(slug)?.name ?? slug;
      for (const l of this.mirrored.get(slug)!) if (l.from === path || l.to === path) out.push({ ...l, canvas });
    }
    return out;
  }

  /** An item was deleted: drop the links other notes hold to it through canvases. */
  itemRemoved(path: string, author: Author = 'you') {
    for (const links of this.mirrored.values()) {
      for (const l of links) {
        if (l.from === path) this.linksDirty.add(l.to);
        if (l.to === path) this.linksDirty.add(l.from);
      }
    }
    this.linksDirty.delete(path);
    this.syncLinks(author);
  }

  private unindex(slug: string) {
    this.setMirrored(slug, []);
    this.unindexFiles(slug);
  }

  private unindexFiles(slug: string) {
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
    this.unindexFiles(slug);
    this.setMirrored(slug, doc.cabinetLinkNotes === true ? canvasItemLinks(doc) : []);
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
        kind: s.kind,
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
    this.syncLinks(author);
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
    let currentLinkNotes: boolean | undefined;
    try {
      currentLinkNotes = parseCanvas(currentText).doc.cabinetLinkNotes;
    } catch {
      currentLinkNotes = undefined;
    }
    delete doc.cabinetName;
    delete doc.cabinetLinkNotes;
    if (currentName !== undefined) doc.cabinetName = currentName;
    if (currentLinkNotes !== undefined) doc.cabinetLinkNotes = currentLinkNotes;
    const text = serializeCanvasChecked(doc);
    if (text === currentText) {
      return { canvas: { ...this.meta(slug, doc, text, mtime), doc, items: this.fileRefs(doc) }, droppedEdges };
    }
    this.write(slug, text, doc);
    this.host.git()?.track(canvasPath(slug), author, opts.message ?? `edit canvas “${canvasName(doc, slug)}”`);
    this.announce({ change: 'updated', slug }, author);
    this.syncLinks(author);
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
    this.host.renamed?.(slug, next, author);
    this.syncLinks(author);
    return this.get(next);
  }

  /** Copy a canvas under a new name (default "<name> copy"). */
  duplicate(slug: string, author: Author = 'you', name?: string): CanvasDetail {
    const { text } = this.readText(slug);
    const { doc } = parseCanvas(text);
    const copyName = name?.trim() || `${canvasName(doc, slug)} copy`;
    return this.create(copyName, author, doc);
  }

  /**
   * Turn on or off mirroring this canvas's arrows between library items into the notes as
   * `[[links]]` (#48). Turning it off removes the links it added.
   */
  setLinkNotes(slug: string, on: boolean, author: Author = 'you'): CanvasDetail {
    const { text } = this.readText(slug);
    const { doc } = parseCanvas(text);
    if (on) doc.cabinetLinkNotes = true;
    else delete doc.cabinetLinkNotes;
    const out = serializeCanvasChecked(doc);
    if (out === text) return this.get(slug);
    const name = canvasName(doc, slug);
    this.write(slug, out, doc);
    this.host.git()?.track(canvasPath(slug), author, `${on ? 'link notes from' : 'stop linking notes from'} canvas “${name}”`);
    this.announce({ change: 'updated', slug }, author);
    this.syncLinks(author);
    return this.get(slug);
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
    this.host.deleted?.(slug, author);
    this.syncLinks(author);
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
    this.syncLinks(author);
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
      this.syncLinks();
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
    this.syncLinks();
  }
}
