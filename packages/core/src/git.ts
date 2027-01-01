import { existsSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import type { Author } from './types.ts';

export function authorIdentity(author: Author): { name: string; email: string } {
  const safe = author.replace(/[^a-zA-Z0-9._-]+/g, '-');
  return { name: author, email: `${safe}@cabinet.local` };
}

interface Pending {
  paths: Set<string>;
  notes: Set<string>;
}

export interface GitOptions {
  debounceMs: number;
  enabled: boolean;
  remote?: string;
  push?: boolean;
  onError?: (e: unknown) => void;
  onCommit?: (info: { author: Author; message: string; files: string[] }) => void;
}

/** Changes are committed after at most this many debounce periods (5 minutes by default). */
const MAX_WAIT = 10;

/**
 * Debounced auto-commit. Changes are grouped per author so every commit is attributable:
 * `you`, `agent:<name>`, `telegram`, `inbox-agent`.
 */
export class AutoCommitter {
  private pending = new Map<Author, Pending>();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();
  private git: SimpleGit;
  /** When the oldest change that is not committed yet was made. */
  private since: number | null = null;
  private ignoreCase: boolean | undefined;

  private root: string;
  private opts: GitOptions;

  constructor(root: string, opts: GitOptions) {
    this.root = root;
    this.opts = opts;
    this.git = simpleGit({ baseDir: root });
  }

  static async ensureRepo(root: string): Promise<void> {
    const git = simpleGit({ baseDir: root });
    if (!existsSync(join(root, '.git'))) {
      await git.init(['-b', 'main']);
    }
    // Committer identity is always "Cabinet"; the author carries who made the change.
    await git.addConfig('user.name', 'Cabinet', false, 'local');
    await git.addConfig('user.email', 'cabinet@cabinet.local', false, 'local');
  }

  setOptions(opts: Partial<GitOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  track(path: string, author: Author, note?: string) {
    if (!this.opts.enabled) return;
    let p = this.pending.get(author);
    if (!p) {
      p = { paths: new Set(), notes: new Set() };
      this.pending.set(author, p);
    }
    p.paths.add(path);
    if (note) p.notes.add(note);
    if (this.timer) clearTimeout(this.timer);
    // Wait for a pause, but not forever: someone who types for an hour gets commits along the way.
    this.since ??= Date.now();
    const left = this.since + this.opts.debounceMs * MAX_WAIT - Date.now();
    this.timer = setTimeout(() => void this.flush(), Math.max(0, Math.min(this.opts.debounceMs, left)));
  }

  get hasPending(): boolean {
    return this.pending.size > 0;
  }

  /** Commit everything pending now. Safe to call repeatedly. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.pending;
    this.pending = new Map();
    this.since = null;
    this.running = this.running.then(() => this.commitBatch(batch)).catch((e) => this.opts.onError?.(e));
    return this.running;
  }

  /** Retry git commands when another process (e.g. an MCP stdio server) holds the index lock. */
  private async retry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (attempt >= 6 || !/index\.lock|unable to create .*lock/i.test(String((e as Error).message))) throw e;
        await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      }
    }
  }

  private async commitBatch(batch: Map<Author, Pending>) {
    let committed = false;
    for (const [author, p] of batch) {
      // A file created and then moved or deleted before the batch is committed (a voice note
      // renamed after transcription) is neither on disk nor known to git: naming it fails the
      // whole `git add`, so leave it out.
      const files = await this.known(await this.recase([...p.paths], author));
      if (!files.length) continue;
      await this.retry(() => this.git.raw(['add', '-A', '--', ...files]));
      const staged = (await this.git.raw(['diff', '--cached', '--name-only'])).trim();
      if (!staged) continue;
      const notes = [...p.notes];
      const subject =
        notes.length === 1 ? `${author}: ${notes[0]}` : notes.length ? `${author}: ${notes.length} changes` : `${author}: update ${files.length} file(s)`;
      const body = notes.length > 1 ? '\n\n' + notes.map((n) => `- ${n}`).join('\n') : '';
      const id = authorIdentity(author);
      await this.retry(() => this.git.raw(['commit', '-q', '-m', subject + body, `--author=${id.name} <${id.email}>`, '--', ...files]));
      committed = true;
      this.opts.onCommit?.({ author, message: subject, files });
    }
    if (committed && this.opts.push && this.opts.remote) {
      try {
        await this.git.push(this.opts.remote, 'main');
      } catch (e) {
        this.opts.onError?.(e);
      }
    }
  }

  /**
   * Make sure the files at `paths` are committed exactly as they are on disk, so removing them
   * can be undone from history even when they were added or edited moments ago. Returns false
   * when they could not be committed (git off, an ignored file, a git error).
   */
  async snapshot(paths: string[], note?: string): Promise<boolean> {
    if (!this.opts.enabled) return false;
    await this.flush(); // changes we know about keep their own author
    if (await this.isCommitted(paths)) return true;
    for (const p of paths) this.track(p, 'you', note); // edited outside Cabinet, not picked up yet
    await this.flush();
    return this.isCommitted(paths);
  }

  private async isCommitted(paths: string[]): Promise<boolean> {
    try {
      const tracked = new Set((await this.git.raw(['ls-files', '-z', '--', ...paths])).split('\0').filter(Boolean));
      if (!paths.every((p) => tracked.has(p))) return false;
      return !(await this.git.raw(['status', '--porcelain', '--', ...paths])).trim();
    } catch {
      return false;
    }
  }

  /**
   * On a disk that ignores case (a Mac), `Econ/x.md` renamed to `econ/x.md` is one file under two
   * names, and git refuses a commit that names both, or skips edits under the name it doesn't
   * know. Give git the name that is on disk, in a commit of its own.
   */
  private async recase(paths: string[], author: Author): Promise<string[]> {
    this.ignoreCase ??= (await this.git.raw(['config', '--get', 'core.ignorecase']).catch(() => '')).trim() === 'true';
    if (!this.ignoreCase) return paths;
    const spelled = new Map(paths.map((p) => [p, this.onDisk(p)]));
    const present = [...new Set(spelled.values())].filter((p): p is string => p !== null);
    if (!present.length) return paths;
    const byName = new Map(present.map((p) => [p.toLowerCase(), p]));
    const tracked = (await this.git.raw(['ls-files', '-z', '--', ...present.map((p) => `:(icase)${p.replace(/[*?[\\]/g, '?')}`)])).split('\0');
    const renamed = tracked.filter((t) => t && byName.has(t.toLowerCase()) && byName.get(t.toLowerCase()) !== t);
    for (const t of renamed) await this.retry(() => this.git.raw(['mv', '-f', t, byName.get(t.toLowerCase())!]));
    if (renamed.length) {
      const id = authorIdentity(author);
      await this.retry(() => this.git.raw(['commit', '-q', '-m', `${author}: rename ${renamed.length} file(s)`, `--author=${id.name} <${id.email}>`]));
    }
    return [...new Set(paths.map((p) => spelled.get(p) ?? p))];
  }

  /** A path the way the disk spells it, or null when nothing is there. */
  private onDisk(path: string): string | null {
    try {
      const real = relative(realpathSync.native(this.root), realpathSync.native(join(this.root, path))).split(sep).join('/');
      return real.toLowerCase() === path.toLowerCase() ? real : path;
    } catch {
      return null;
    }
  }

  /** Markdown files, and these other ones, that differ from the last commit: edited, added or deleted while Cabinet was closed. */
  async changedFiles(others: string[] = []): Promise<string[]> {
    try {
      const out = (await this.git.raw(['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', ':(glob)**/*.md', ...others])).split('\0');
      return out.filter(Boolean).map((l) => l.slice(3));
    } catch {
      return [];
    }
  }

  /** The paths that are on disk or tracked by git (so a deletion can still be staged). */
  private async known(paths: string[]): Promise<string[]> {
    const missing = paths.filter((p) => !existsSync(join(this.root, p)));
    if (!missing.length) return paths;
    const tracked = new Set((await this.git.raw(['ls-files', '-z', '--', ...missing])).split('\0').filter(Boolean));
    return paths.filter((p) => !missing.includes(p) || tracked.has(p));
  }

  async log(limit = 20, path?: string): Promise<Array<{ hash: string; date: string; author: string; message: string }>> {
    try {
      const r = await this.git.log({ maxCount: limit, ...(path ? { file: path } : {}) });
      return r.all.map((c) => ({ hash: c.hash, date: c.date, author: c.author_name, message: c.message }));
    } catch {
      return [];
    }
  }

  async close() {
    await this.flush();
  }
}
