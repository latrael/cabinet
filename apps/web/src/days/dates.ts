// Weeks and months for the calendar. A day is a plain `2026-12-31`, never a moment, so the nights the clocks
// change can't move one. Weeks start on Monday.
import { addDays, daysBetween, dayTitle, weekday } from '@cabinet/core/days';
import type { Color } from '@cabinet/core/kinds';

const say = (day: string, how: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...how });
/** Thursday */
export const weekdayName = (day: string) => say(day, { weekday: 'long' });
const COLORS: Color[] = ['blue', 'teal', 'green', 'orange', 'gold', 'red', 'purple'];
/** Every day of the week has its own. */
export const weekdayColor = (day: string) => COLORS[weekday(day)];
/** Thu */
export const weekdayShort = (day: string) => say(day, { weekday: 'short' });
/** Dec 31 */
export const shortDay = (day: string) => say(day, { month: 'short', day: 'numeric' });
/** Thursday, December 31, 2026 */
export const fullDay = (day: string) => `${weekdayName(day)}, ${dayTitle(day)}`;
/** December 2026 */
export const monthTitle = (day: string) => say(`${day.slice(0, 7)}-01`, { month: 'long', year: 'numeric' });
export const dayNumber = (day: string) => Number(day.slice(8));
export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

/** The seven days of the week a day is in. */
export function weekOf(day: string): string[] {
  const monday = addDays(day, -weekday(day));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** "December 7 to 13, 2026", "December 28, 2026 to January 3, 2027". */
export function weekTitle(day: string): string {
  const week = weekOf(day);
  const [from, fromYear] = dayTitle(week[0]).split(', ');
  const [to, toYear] = dayTitle(week[6]).split(', ');
  return `${from}${fromYear === toYear ? '' : `, ${fromYear}`} to ${sameMonth(week[0], week[6]) ? dayNumber(week[6]) : to}, ${toYear}`;
}

/** The same day `n` months on, or that month's last when it is shorter. */
export function addMonths(day: string, n: number): string {
  const at = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + n;
  const first = (m: number) => `${String(Math.floor(m / 12)).padStart(4, '0')}-${String((m % 12) + 1).padStart(2, '0')}-01`;
  return addDays(first(at), Math.min(dayNumber(day), daysBetween(first(at), first(at + 1))) - 1);
}

/** The whole weeks a month is in. `weeks`: always that many, so the small month keeps its height. */
export function monthGrid(day: string, weeks?: number): string[] {
  const first = `${day.slice(0, 7)}-01`;
  const before = weekday(first);
  const length = daysBetween(first, addMonths(first, 1));
  return Array.from({ length: (weeks ?? Math.ceil((before + length) / 7)) * 7 }, (_, i) => addDays(first, i - before));
}

export type View = 'day' | 'week' | 'month';
/** Where "Earlier" and "Later" go. */
export const step = (day: string, view: View, n: number) => (view === 'month' ? addMonths(day, n) : addDays(day, view === 'week' ? n * 7 : n));

/** A day gone by, the way you would say it: yesterday, Tuesday, Dec 9. */
export function agoName(day: string, now: string): string {
  const n = daysBetween(day, now);
  return n === 1 ? 'yesterday' : n > 1 && n < 7 ? weekdayName(day) : shortDay(day);
}
