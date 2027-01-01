// The day a task is due, said and read the way you would: tomorrow, fri, jan 12. Pure.
import { addDays, daysBetween, isDay, weekday } from '@cabinet/core/days';
import { isDue } from '@cabinet/core/tasks';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** "jan" and "sept" are enough. "ma" could be two of them. */
const indexIn = (names: string[], word: string) => (word.length < 3 ? -1 : names.findIndex((n) => n.startsWith(word)));
const two = (n: number) => String(n).padStart(2, '0');

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export const weekdayOf = (day: string) => capital(WEEKDAYS[weekday(day)]);
/** "Jan 12". */
export const shortDay = (day: string) => `${capital(MONTHS[Number(day.slice(5, 7)) - 1]).slice(0, 3)} ${Number(day.slice(8))}`;

/** When a task is due, the way you would say it: Today, Friday, Jan 12, March. */
export function dueLabel(due: string, now: string): string {
  const year = due.slice(0, 4) === now.slice(0, 4) ? '' : due.slice(0, 4);
  if (due.length === 7) return capital(MONTHS[Number(due.slice(5)) - 1]) + (year && ` ${year}`);
  const days = daysBetween(now, due);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return weekdayOf(due);
  return shortDay(due) + (year && Math.abs(days) >= 180 ? `, ${year}` : '');
}
export const isLate = (t: { due?: string; done: boolean }, now: string) => !t.done && !!t.due && t.due < (t.due.length === 7 ? now.slice(0, 7) : now);

export const nextWeek = (now: string) => addDays(now, 7 - weekday(now));

/** The day (or the month) that is meant, or null. One without a year is the next one there is. */
export function readWhen(typed: string, now: string): string | null {
  const s = typed.trim().toLowerCase().replace(/[,./\s-]+/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').trim();
  if (/^tod(ay?)?$/.test(s)) return now;
  if (/^(tom(or(r(ow?)?)?)?|tmrw?)$/.test(s)) return addDays(now, 1);
  if (/^next ?week$/.test(s)) return nextWeek(now);
  const iso = s.replace(/ /g, '-');
  if (isDue(iso)) return iso.length === 7 || isDay(iso) ? iso : null;
  const day = indexIn(WEEKDAYS, s);
  if (day >= 0) return addDays(now, (day - weekday(now) + 7) % 7 || 7);

  const words = s.split(' ');
  // "jan 12", "12 jan" and "1 12", each with a year or without.
  const named = words.findIndex((w) => indexIn(MONTHS, w) >= 0);
  const numbers = words.filter((_, i) => i !== named).map((w) => (/^\d{1,4}$/.test(w) ? Number(w) : NaN));
  if (numbers.some(Number.isNaN)) return null;
  const month = named >= 0 ? indexIn(MONTHS, words[named]) + 1 : numbers.shift();
  if (!month || month > 12) return null;
  const date = numbers[0] !== undefined && numbers[0] <= 31 ? numbers.shift() : undefined;
  const year = numbers.shift();
  if (numbers.length || (year !== undefined && year < 2000) || (named < 0 && date === undefined)) return null;
  if (date === undefined) return `${year ?? Number(now.slice(0, 4)) + (month < Number(now.slice(5, 7)) ? 1 : 0)}-${two(month)}`;
  const monthDay = `${two(month)}-${two(date)}`;
  const then = `${year ?? Number(now.slice(0, 4)) + (monthDay < now.slice(5) ? 1 : 0)}-${monthDay}`;
  return isDay(then) ? then : null;
}

/** What was typed without its `due:tomorrow`, and the day that says. Up to three words belong to it. */
export function takeDue(typed: string, now: string): { text: string; due?: string } {
  const m = /(^|\s)due:\s*(\S+(?:\s+\S+)?(?:\s+\S+)?)/i.exec(typed);
  if (!m) return { text: typed.trim() };
  const words = m[2].split(/(\s+)/);
  for (let n = words.length; n > 0; n -= 2) {
    const said = words.slice(0, n).join('');
    const due = readWhen(said, now);
    if (!due) continue;
    const rest = typed.slice(m.index + m[0].length - m[2].length + said.length);
    return { text: `${typed.slice(0, m.index)} ${rest}`.replace(/\s{2,}/g, ' ').trim(), due };
  }
  return { text: typed.trim() };
}
