import { dayTitle } from '@cabinet/core/days';
import { useToday } from '../lib/base.ts';
import { weekdayColor, weekdayName } from './dates.ts';
import { DayNote } from './DayNote.tsx';

/** A day's note beside another page: to write in while you look at something else. */
export function DayBeside({ day }: { day: string }) {
  const now = useToday();
  return (
    <div className="dy-beside">
      <p className={`dy-weekday c-${weekdayColor(day)}`}>
        {weekdayName(day)}
        {day === now && <span className="c-pink">Today</span>}
      </p>
      <h2>{dayTitle(day)}</h2>
      <DayNote day={day} placeholder={day === now ? undefined : 'Nothing was written this day'} links />
    </div>
  );
}
