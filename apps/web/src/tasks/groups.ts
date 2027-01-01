// The tasks page: which ones are shown under which heading. Pure.
import { addDays } from '@cabinet/core/days';
import { DAY_KIND } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import type { TaskView } from '../lib/base.ts';

export type When = 'late' | 'today' | 'week' | 'later' | 'none';

export const WHENS: Array<{ id: When; title: string }> = [
  { id: 'late', title: 'Late' },
  { id: 'today', title: 'Today' },
  { id: 'week', title: 'This week' },
  { id: 'later', title: 'Later' },
  { id: 'none', title: 'No date' },
];

/** "This week" is the next six days, so on a Sunday it isn't empty. Something for a month is late when the month is over. */
export function whenOf(due: string | undefined, now: string): When {
  if (!due) return 'none';
  if (due.length === 7) return due < now.slice(0, 7) ? 'late' : 'later';
  if (due < now) return 'late';
  if (due === now) return 'today';
  return due <= addDays(now, 6) ? 'week' : 'later';
}

export interface Row {
  key: string;
  task: TaskView;
}

export interface Group {
  id: string;
  title: string;
  /** The page they are all in, when that is what groups them. */
  item?: ItemSummary;
  rows: Row[];
}

/** What was on the page since it was opened, so nothing jumps away from under the pointer. */
export interface Visit {
  /** Tasks that were open: ticked now, they stay where they are. */
  open: Set<string>;
  /** When each page had changed last. Ticking changes it, and would bring the page to the top. */
  changed: Map<string, string>;
}

export const taskKey = (t: Pick<TaskView, 'itemId' | 'text'>) => `${t.itemId}\n${t.text}`;

/** A task is known by its page and its words: lines move when something is written above them. */
export function rowsOf(tasks: TaskView[]): Row[] {
  const seen = new Map<string, number>();
  return tasks.map((task) => {
    const key = taskKey(task);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { key: n > 1 ? `${key}\n${n}` : key, task };
  });
}

export function look(visit: Visit, rows: Row[]) {
  for (const { key, task } of rows) {
    if (!task.done) visit.open.add(key);
    if (!visit.changed.has(task.itemId)) visit.changed.set(task.itemId, task.item.updated);
  }
}

/** All the words have to be in the task or in the name of its page. */
export function matchesTask(task: TaskView, typed: string): boolean {
  const text = `${task.text}\n${task.item.title}`.toLowerCase();
  return typed
    .toLowerCase()
    .split(/\s+/)
    .every((w) => text.includes(w));
}

const isDayNote = (item: ItemSummary, day: string) => item.kind === DAY_KIND && item.slug === day;

export function groupTasks(rows: Row[], by: 'date' | 'page', now: string, visit: Visit): { groups: Group[]; done: Row[] } {
  const changed = (r: Row) => visit.changed.get(r.task.itemId) ?? r.task.item.updated;
  // Today's note first, where new ones go, then the page you were on last.
  const byPage = (a: Row, b: Row) =>
    Number(isDayNote(b.task.item, now)) - Number(isDayNote(a.task.item, now)) || changed(b).localeCompare(changed(a)) || a.task.itemId.localeCompare(b.task.itemId) || a.task.line - b.task.line;
  const here: Row[] = [];
  const done: Row[] = [];
  for (const r of rows) (r.task.done && !visit.open.has(r.key) ? done : here).push(r);
  here.sort(byPage);
  done.sort(byPage);

  const groups = new Map<string, Group>(by === 'date' ? WHENS.map((w) => [w.id, { ...w, rows: [] }]) : []);
  for (const r of here) {
    const id = by === 'date' ? whenOf(r.task.due, now) : r.task.itemId;
    const group = groups.get(id);
    if (group) group.rows.push(r);
    else groups.set(id, { id, title: r.task.item.title, item: r.task.item, rows: [r] });
  }
  // "March" comes after the days of March.
  const due = (r: Row) => (r.task.due!.length === 7 ? `${r.task.due}-99` : r.task.due!);
  if (by === 'date') for (const g of groups.values()) if (g.id !== 'none') g.rows.sort((a, b) => due(a).localeCompare(due(b)));
  return { groups: [...groups.values()].filter((g) => g.rows.length), done };
}
