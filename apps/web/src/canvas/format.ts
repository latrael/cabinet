// Small text helpers for canvases. Pure.

export const NEW_CANVAS_NAME = 'Untitled canvas';

/** `name`, or `name 2`, `name 3`… when another canvas already has that name (case-insensitive). */
export function uniqueCanvasName(name: string, existing: Iterable<string>): string {
  const clean = name.trim() || NEW_CANVAS_NAME;
  const taken = new Set([...existing].map((n) => n.trim().toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; ; n++) {
    const candidate = `${clean} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** "2 hours ago", "3 days ago", "1 week ago". */
export function editedAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${plural(days, 'day')} ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${plural(weeks, 'week')} ago`;
  const d = new Date(iso);
  return `on ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })}`;
}

/** "9 items · 4 arrows · edited 2 hours ago" */
export function canvasMeta(c: { nodeCount: number; edgeCount: number; updated: string }, now = Date.now()): string {
  return `${plural(c.nodeCount, 'item')} · ${plural(c.edgeCount, 'arrow')} · edited ${editedAgo(c.updated, now)}`;
}
