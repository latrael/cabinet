import { useQuery } from '@tanstack/react-query';
import { tasksQuery } from '../lib/base.ts';
import { TaskCheck } from '../ui/ui.tsx';

/** `/tasks`: every checkbox in your notes. */
export function TasksPage() {
  const tasks = useQuery(tasksQuery).data ?? [];
  return (
    <div className="sh-scroll" data-scroll-restoration-id="tasks">
      <div className="sh-page">
        <h1 className="page-title">Tasks</h1>
        {tasks.map((t) => (
          <div key={`${t.itemId}:${t.line}`} className="flex items-center gap-2 py-1">
            <TaskCheck task={t} />
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
