import type { Author, Library } from '@cabinet/core';

/** An in-memory job: a closure that is lost if the process stops (e.g. the stdio MCP server). */
export interface Job {
  key: string; // dedupe key, e.g. "extract:<id>"
  label: string;
  itemId?: string;
  run: () => Promise<void>;
}

/**
 * A durable job: persisted to `state.sqlite` before it runs and resumed on startup. Its work is
 * done by the handler registered for its `kind` (see `JobRunner.handle`).
 */
export interface DurableJob {
  kind: string;
  itemId: string;
  author: Author;
  label: string;
  /** Dedupe key; defaults to `<kind>:<itemId>`. */
  key?: string;
}

export type JobHandler = (itemId: string, author: Author) => Promise<void>;

interface Queued {
  key: string;
  label: string;
  itemId?: string;
  run: () => Promise<void>;
  durable: boolean;
}

/** Attempts (including the first) before a failing durable job is dropped. */
export const MAX_ATTEMPTS = 3;

export interface JobRunnerOptions {
  /** Delay before retrying a failed durable job, per attempt made so far. Default 15 s. */
  retryDelayMs?: number;
}

/**
 * Small in-process job queue. Background work never blocks a capture. Durable jobs are written
 * to `state.sqlite` first, deleted when they finish, retried up to three times when they throw,
 * and picked up again by `resume()` after a restart or crash.
 */
export class JobRunner {
  private queue: Queued[] = [];
  private active = new Set<string>();
  private delayed = new Map<string, ReturnType<typeof setTimeout>>();
  private idleWaiters: Array<() => void> = [];
  private handlers = new Map<string, JobHandler>();
  private lib: Library;
  private concurrency: number;
  private retryDelayMs: number;
  private stopped = false;
  failures: Array<{ key: string; error: string; at: string }> = [];

  constructor(lib: Library, concurrency = 2, opts: JobRunnerOptions = {}) {
    this.lib = lib;
    this.concurrency = concurrency;
    this.retryDelayMs = opts.retryDelayMs ?? 15_000;
  }

  /** Register the function that does the work of durable jobs of one kind. */
  handle(kind: string, handler: JobHandler) {
    this.handlers.set(kind, handler);
  }

  hasHandler(kind: string): boolean {
    return this.handlers.has(kind);
  }

  add(job: Job | DurableJob) {
    if ('run' in job) {
      if (this.known(job.key)) return;
      this.queue.push({ ...job, durable: false });
      this.pump();
      return;
    }
    const key = job.key ?? `${job.kind}:${job.itemId}`;
    if (this.known(key)) return;
    try {
      this.lib.state.addJob({ key, kind: job.kind, itemId: job.itemId, author: job.author, label: job.label });
    } catch (e) {
      // The state store is optional for correctness: run the job anyway.
      this.lib.emit('error-log', e);
    }
    this.enqueueDurable(key, job.kind, job.itemId, job.author, job.label);
  }

  /** Queue every durable job left in `state.sqlite` (after a restart). Returns how many. */
  resume(): number {
    let n = 0;
    for (const j of this.lib.state.storedJobs()) {
      if (this.known(j.key)) continue;
      if (j.attempts >= MAX_ATTEMPTS) {
        this.lib.state.removeJob(j.key);
        this.recordFailure(j.key, `gave up after ${j.attempts} attempts`);
        continue;
      }
      if (!this.handlers.has(j.kind)) {
        this.lib.state.removeJob(j.key);
        this.lib.emit('error-log', new Error(`dropped job ${j.key}: no handler for “${j.kind}”`));
        continue;
      }
      this.enqueueDurable(j.key, j.kind, j.itemId, j.author, j.label);
      n++;
    }
    return n;
  }

  get pending(): number {
    return this.queue.length + this.active.size + this.delayed.size;
  }

  /** Stop scheduling retries (shutdown). Their rows stay stored and resume on the next start. */
  stop() {
    this.stopped = true;
    for (const t of this.delayed.values()) clearTimeout(t);
    this.delayed.clear();
    this.wakeIdle();
  }

  private known(key: string): boolean {
    return this.active.has(key) || this.delayed.has(key) || this.queue.some((j) => j.key === key);
  }

  private enqueueDurable(key: string, kind: string, itemId: string, author: Author, label: string) {
    const run = async () => {
      const handler = this.handlers.get(kind);
      if (!handler) throw new Error(`no handler for job kind “${kind}”`);
      await handler(itemId, author);
    };
    this.queue.push({ key, label, itemId, run, durable: true });
    this.pump();
  }

  private recordFailure(key: string, error: string) {
    this.failures.unshift({ key, error, at: new Date().toISOString() });
    this.failures.length = Math.min(this.failures.length, 50);
  }

  private wakeIdle() {
    if (this.pending === 0) for (const w of this.idleWaiters.splice(0)) w();
  }

  private pump() {
    while (this.active.size < this.concurrency && this.queue.length) {
      const job = this.queue.shift()!;
      this.active.add(job.key);
      let attempts = 0;
      if (job.durable) {
        try {
          attempts = this.lib.state.bumpJobAttempt(job.key);
        } catch {
          /* state closed: run without bookkeeping */
        }
      }
      this.lib.emit('event', { kind: 'job', origin: 'app', id: job.itemId, data: { key: job.key, label: job.label, state: 'started' } });
      let retry = false;
      job
        .run()
        .then(() => {
          if (job.durable) this.forget(job.key);
        })
        .catch((e) => {
          const msg = String(e?.message ?? e);
          this.lib.emit('error-log', e);
          if (job.durable && attempts > 0 && attempts < MAX_ATTEMPTS && !this.stopped) {
            retry = true;
          } else {
            this.recordFailure(job.key, msg);
            if (job.durable && !this.stopped) this.forget(job.key);
          }
        })
        .finally(() => {
          this.active.delete(job.key);
          this.lib.emit('event', { kind: 'job', origin: 'app', id: job.itemId, data: { key: job.key, label: job.label, state: retry ? 'retrying' : 'done' } });
          if (retry) {
            const t = setTimeout(() => {
              this.delayed.delete(job.key);
              if (this.stopped) return this.wakeIdle();
              this.queue.push(job);
              this.pump();
            }, this.retryDelayMs * attempts);
            t.unref?.();
            this.delayed.set(job.key, t);
          }
          this.pump();
          this.wakeIdle();
        });
    }
  }

  private forget(key: string) {
    try {
      this.lib.state.removeJob(key);
    } catch {
      /* state closed */
    }
  }

  /** Resolves when the queue is empty (tests, shutdown). */
  idle(): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }
}
