import { useParams } from '@tanstack/react-router';
import { dayTitle } from '@cabinet/core/days';
import { useToday } from '../lib/base.ts';

/** `/today` and `/day/$date`. */
export function DayPage() {
  const { date } = useParams({ strict: false }) as { date?: string };
  const now = useToday();
  return (
    <div className="sh-scroll" data-scroll-restoration-id="day">
      <div className="sh-page">
        <h1 className="page-title">{dayTitle(date ?? now)}</h1>
      </div>
    </div>
  );
}
