import { useState } from 'react';
import { dayTitle } from '@cabinet/core/days';
import { addTask, today, useToday, type TaskView } from '../lib/base.ts';
import { toast } from '../lib/store.ts';
import { ItemChip, TaskCheck } from '../ui/ui.tsx';
import './tasks.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** When a task is due, the way you would say it: Today, Friday, Jan 12, March. */
export function dueLabel(due: string, now: string): string {
  const year = now.slice(0, 4);
  if (/^\d{4}-\d{2}$/.test(due)) return MONTHS[Number(due.slice(5)) - 1] + (due.startsWith(year) ? '' : ` ${due.slice(0, 4)}`);
  const days = Math.round((Date.parse(due) - Date.parse(now)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return WEEKDAYS[new Date(`${due}T00:00:00Z`).getUTCDay()];
  const [monthDay, y] = dayTitle(due).split(', ');
  const short = monthDay.replace(/^([A-Z][a-z]{2})[a-z]*/, '$1');
  return y === year || Math.abs(days) < 180 ? short : `${short}, ${y}`;
}
export const isLate = (t: Pick<TaskView, 'due' | 'done'>, now: string) => !t.done && !!t.due && t.due < (t.due.length === 7 ? now.slice(0, 7) : now);

/** One task on a line: its box, its text, when it is due. `from` also shows the page it is written in. */
export function TaskRow({ task, from }: { task: TaskView; from?: boolean }) {
  const now = useToday();
  return (
    <div className="tk-row" data-done={task.done || undefined}>
      <TaskCheck task={task} />
      <span className="tk-text">{task.text}</span>
      {from && <ItemChip item={task.item} />}
      {task.due && (
        <span className="tk-due" data-late={isLate(task, now) || undefined}>
          {dueLabel(task.due, now)}
        </span>
      )}
    </div>
  );
}

/** A line to write a new task on. It goes in `itemId` or `day`, or else in today's note. */
export function TaskAdd({ itemId, day, autoFocus, placeholder = 'Add a task' }: { itemId?: string; day?: string; autoFocus?: boolean; placeholder?: string }) {
  const [text, setText] = useState('');
  return (
    <form
      className="tk-add"
      onSubmit={(e) => {
        e.preventDefault();
        const t = text.trim();
        if (!t) return;
        setText('');
        addTask({ text: t, itemId, day: itemId ? undefined : (day ?? today()) }).catch((err: Error) => {
          setText(t);
          toast(`Couldn’t add that: ${err.message}`, { tone: 'error' });
        });
      }}
    >
      <span className="ui-check" aria-hidden />
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} />
    </form>
  );
}
