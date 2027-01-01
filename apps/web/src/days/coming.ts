import { addDays } from '@cabinet/core/days';
import type { TaskView } from '../lib/base.ts';

/** Open tasks with a date after today (or from today on), the soonest first. One due "some time in January" comes after the days of January. */
export function comingUp(tasks: TaskView[], now: string, { today = false, days = 30, limit = 6 } = {}): TaskView[] {
  const until = addDays(now, days);
  const order = (t: TaskView) => (t.due!.length === 7 ? `${t.due}-99` : t.due!);
  return tasks
    .filter((t) => !t.done && t.due && (t.due.length === 7 ? t.due >= now.slice(0, 7) && t.due <= until.slice(0, 7) : (today ? t.due >= now : t.due > now) && t.due <= until))
    .sort((a, b) => order(a).localeCompare(order(b)))
    .slice(0, limit);
}
