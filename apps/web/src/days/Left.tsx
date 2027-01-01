import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { tasksQuery, type TaskView } from '../lib/base.ts';
import { toast } from '../lib/store.ts';
import { TaskRow } from '../tasks/TaskRow.tsx';
import { leftLabel, leftOver, moveToToday } from './leftover.ts';

/** One quiet line on today's page about tasks in the last daily notes. It opens them, to tick or to move to today. */
export function Left({ now }: { now: string }) {
  const qc = useQueryClient();
  const tasks = leftOver(useQuery(tasksQuery).data ?? [], now);
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState<string[]>([]);
  if (!tasks.length) return null;

  const keyOf = (t: TaskView) => `${t.itemId}:${t.line}:${t.text}`;
  const several = new Set(tasks.map((t) => t.itemId)).size > 1;
  const move = async (t: TaskView) => {
    setMoving((l) => [...l, keyOf(t)]);
    try {
      await moveToToday(t, now);
    } catch (e) {
      toast(`Couldn’t move that task. ${(e as Error).message}`, { tone: 'error', ms: 7000 });
    }
    await qc.invalidateQueries({ queryKey: ['tasks'] });
    setMoving((l) => l.filter((k) => k !== keyOf(t)));
  };
  return (
    <section className="dy-left" aria-label="Left from before">
      <button type="button" className="dy-left-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight aria-hidden />
        {leftLabel(tasks, now)}
      </button>
      {open &&
        tasks.map((t) => (
          <div key={keyOf(t)} className="dy-left-task">
            <TaskRow task={t} from={several} />
            <button type="button" className="dy-quiet" disabled={moving.includes(keyOf(t))} onClick={() => void move(t)} aria-label={`Move “${t.text}” to today`}>
              Move to today
            </button>
          </div>
        ))}
    </section>
  );
}
