// Tasks of the last daily notes that were never ticked, and moving one to today.
import { addDays, isDay } from '@cabinet/core/days';
import { DAY_KIND } from '@cabinet/core/kinds';
import { appendTask, parseTasks, taskLine } from '@cabinet/core/tasks';
import type { Task } from '@cabinet/core/types';
import { api, ApiError, type Item, type ItemDetail } from '../lib/api.ts';
import { ensureDay, type TaskView } from '../lib/base.ts';
import { agoName } from './dates.ts';

/** Further back than this, a task in a daily note has been let go. */
const DAYS = 14;

/** What is left of the last daily notes, the newest first. Something planned for later isn't left. */
export function leftOver(tasks: TaskView[], now: string): TaskView[] {
  return tasks
    .filter((t) => !t.done && t.item.kind === DAY_KIND && isDay(t.item.slug) && t.item.slug < now && t.item.slug >= addDays(now, -DAYS) && !(t.due && t.due > now))
    .sort((a, b) => b.item.slug.localeCompare(a.item.slug) || a.line - b.line);
}

/** "3 left from Tuesday", "5 left since Monday". */
export function leftLabel(tasks: TaskView[], now: string): string {
  const days = tasks.map((t) => t.item.slug).sort();
  return `${tasks.length} left ${days[0] === days.at(-1) ? 'from' : 'since'} ${agoName(days[0], now)}`;
}

const indent = (line: string) => /^\s*/.exec(line)![0].length;

/** A note without one of its open tasks, and the task's own lines: with what is indented under it. Null when it is gone. */
export function takeTask(body: string, task: Pick<Task, 'line' | 'text'>): { rest: string; lines: string[] } | null {
  const found = parseTasks(body)
    .filter((t) => !t.done && t.text === task.text)
    .sort((a, b) => Math.abs(a.line - task.line) - Math.abs(b.line - task.line))[0];
  if (!found) return null;
  const lines = body.split('\n');
  const deep = indent(lines[found.line]);
  let end = found.line + 1;
  while (end < lines.length && lines[end].trim() && indent(lines[end]) > deep) end++;
  const under = lines.slice(found.line + 1, end).map((l) => l.slice(deep));
  const before = lines.slice(0, found.line);
  const after = lines.slice(end);
  // It stood by itself: one of the blank lines around it goes too.
  if (!before.at(-1)?.trim() && !after[0]?.trim()) after.shift();
  return { rest: [...before, ...after].join('\n'), lines: [taskLine(found.text, found.due), ...under] };
}

/** Where a new task goes, with everything under it. */
export function putTask(body: string, lines: string[]): string {
  const here = '\u0001';
  return appendTask(body, here).replace(taskLine(here), () => lines.join('\n'));
}

/** Change a note's text, again on top of what is there when it changed meanwhile. */
async function edit(item: Item, fn: (body: string) => string) {
  for (let tries = 1; ; tries++) {
    try {
      return await api(`/api/items/${item.id}`, { method: 'PUT', json: { body: fn(item.body), baseHash: item.hash } });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409) || tries === 4) throw e;
      item = e.data.current as Item;
    }
  }
}

/** It is written in today's note before it leaves the old one, so it can't get lost on the way. */
export async function moveToToday(task: TaskView, now: string) {
  const { item: from } = await api<ItemDetail>(`/api/items/${task.itemId}`);
  const taken = takeTask(from.body, task);
  if (!taken) throw new Error('It isn’t in that note any more.');
  const { item: to } = await ensureDay(now);
  await edit(to, (body) => putTask(body, taken.lines));
  try {
    await edit(from, (body) => takeTask(body, task)?.rest ?? body);
  } catch (e) {
    throw new Error(`It is in today’s note now, but also still in the old one: ${(e as Error).message}`);
  }
}
