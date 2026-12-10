// A bounded undo/redo stack of immutable snapshots. Pure.

export const HISTORY_LIMIT = 100;

export interface HistoryEntry<T> {
  /** The value before the step. Undo restores it. */
  before: T;
  /** The value after the step. Redo restores it. */
  after: T;
  /** Short description, announced on undo and redo ("Move 2 cards"). */
  label: string;
}

export class History<T> {
  private past: HistoryEntry<T>[] = [];
  private future: HistoryEntry<T>[] = [];
  readonly limit: number;

  constructor(limit = HISTORY_LIMIT) {
    this.limit = limit;
  }

  /** Record a step. Clears the redo stack; drops the oldest step past the limit. */
  push(before: T, after: T, label: string) {
    this.past.push({ before, after, label });
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.future = [];
  }

  /** Step back. Returns the entry undone (restore `entry.before`), or null when there is none. */
  undo(): HistoryEntry<T> | null {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    return entry;
  }

  /** Step forward again. Returns the entry redone (restore `entry.after`), or null. */
  redo(): HistoryEntry<T> | null {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    return entry;
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get size() {
    return this.past.length;
  }
}
