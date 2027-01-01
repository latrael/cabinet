import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dayQuery, useKinds, useToday } from '../lib/base.ts';
import { itemInfo, RefLink, useHere } from '../lib/go.tsx';
import { TaskRow } from '../tasks/TaskRow.tsx';
import { RefRow } from '../ui/ui.tsx';
import { shortDay, weekdayName } from './dates.ts';
import { Month } from './Month.tsx';
import './days.css';

const ROWS = 20;

/** The month, and what is on the day picked in it. */
export function CalendarPanel() {
  const now = useToday();
  const here = useHere();
  const kinds = useKinds();
  // It starts on the day the page shows, and goes along when that changes.
  const shown = here?.startsWith('day:') ? here.slice('day:'.length) : now;
  const [day, setDay] = useState(shown);
  const [seen, setSeen] = useState(shown);
  if (seen !== shown) {
    setSeen(shown);
    setDay(shown);
  }
  const { data } = useQuery(dayQuery(day));
  const { note, due = [], made = [] } = data ?? {};
  return (
    <div className="dy-panel">
      <Month day={day} onPick={setDay} />
      <section aria-label={`${weekdayName(day)}, ${shortDay(day)}`} data-testid="picked-day">
        <header>
          <h3>
            {weekdayName(day)}, {shortDay(day)}
          </h3>
          <RefLink to={`day:${day}`} className="ui-button" draggable={false}>
            Open
          </RefLink>
        </header>
        {note?.excerpt && (
          <RefLink to={`day:${day}`} item={note} className="dy-panel-note">
            {note.excerpt}
          </RefLink>
        )}
        {due.length > 0 && <h4 className="dy-head">Due</h4>}
        {due.map((t) => (
          <TaskRow key={`${t.itemId}:${t.line}`} task={t} />
        ))}
        {made.length > 0 && <h4 className="dy-head">Made</h4>}
        {made.slice(0, ROWS).map((i) => (
          <RefRow key={i.id} info={itemInfo(i, kinds)} className="dy-row" />
        ))}
        {made.length > ROWS && <p className="dy-nothing">{made.length - ROWS} more on the day’s own page.</p>}
        {data && !note?.excerpt && !due.length && !made.length && <p className="dy-nothing">{day > now ? 'Nothing is planned for this day yet.' : 'Nothing on this day.'}</p>}
      </section>
    </div>
  );
}
