import { useQuery } from '@tanstack/react-query';
import { tasksQuery } from '../lib/base.ts';
import { TaskAdd, TaskRow } from './TaskRow.tsx';

/** `/tasks`: every checkbox in your notes. */
export function TasksPage() {
  const tasks = useQuery(tasksQuery).data ?? [];
  return (
    <div className="sh-scroll" data-scroll-restoration-id="tasks">
      <div className="sh-page">
        <h1 className="page-title">Tasks</h1>
        <TaskAdd />
        {tasks.map((t) => (
          <TaskRow key={`${t.itemId}:${t.line}`} task={t} from />
        ))}
      </div>
    </div>
  );
}
