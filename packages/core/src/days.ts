// Days: a daily note is `notes/Daily/2026-12-31.md`. Pure module (no Node imports), shared with the web app.

/** Daily notes live here, under `notes/`. */
export const DAILY_FOLDER = 'Daily';

/** `2026-12-31`, and a day that exists. */
export function isDay(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The day `n` days after (or before) this one. */
export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
}

/** 0 is Monday. */
export function weekday(day: string): number {
  return (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
}

/** ISO week number. */
export function weekNumber(day: string): number {
  const thursday = addDays(day, 3 - weekday(day));
  return 1 + Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7);
}

/** "December 31, 2026", the title of a daily note. */
export function dayTitle(day: string): string {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
}

/** A time zone the computer knows, or its own. */
export function safeZone(tz: string | undefined | null): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

const formats = new Map<string, Intl.DateTimeFormat>();
function wallClock(at: Date, tz?: string): { day: string; ms: number } {
  const key = tz ?? '';
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formats.set(key, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, ms: Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) };
}

/** The day it is at this moment, in a time zone (the computer's own when left out). */
export function dayOf(at: Date | string, tz?: string): string {
  const d = typeof at === 'string' ? new Date(at) : at;
  return Number.isNaN(d.getTime()) ? '' : wallClock(d, tz).day;
}

/** When a day starts, as an ISO time in UTC like the ones in the frontmatter. */
export function startOfDay(day: string, tz?: string): string {
  const want = Date.parse(day + 'T00:00:00Z');
  // The offset at midnight, found in two steps so the days the clocks change come out right.
  let at = want;
  for (let i = 0; i < 2; i++) at = want - (wallClock(new Date(at), tz).ms - at);
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The first moment of `from` and the first moment after `to`. */
export function dayRange(from: string, to: string, tz?: string): [start: string, end: string] {
  return [startOfDay(from, tz), startOfDay(addDays(to, 1), tz)];
}
