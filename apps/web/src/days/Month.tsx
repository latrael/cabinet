import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, weekday } from '@cabinet/core/days';
import { daysQuery, useToday } from '../lib/base.ts';
import { RefLink } from '../lib/go.tsx';
import { IconButton } from '../ui/ui.tsx';
import { addMonths, dayNumber, fullDay, monthGrid, monthTitle, sameMonth } from './dates.ts';
import './days.css';

const MOVES: Record<string, (day: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  Home: (d) => addDays(d, -weekday(d)),
  End: (d) => addDays(d, 6 - weekday(d)),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

/** A small month: days with something on them have a dot. Picking a day calls `onPick`; without it the day opens. */
export function Month({ day, onPick }: { day: string; onPick?: (day: string) => void }) {
  const now = useToday();
  const grid = useRef<HTMLDivElement>(null);
  /** The month on show is the one this day is in, and Tab goes to it. */
  const [at, setAt] = useState(day);
  const [seen, setSeen] = useState(day);
  if (seen !== day) {
    setSeen(day);
    setAt(day);
  }
  const days = monthGrid(at, 6);
  const busy = new Set(useQuery(daysQuery(days[0], days.at(-1)!)).data?.filter((d) => d.note || d.made.length).map((d) => d.day));

  // After an arrow key the focus goes along, into the next month when it has to.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus();
  }, [at]);
  const onKeyDown = (e: KeyboardEvent) => {
    const to = MOVES[e.key];
    if (!to || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    moved.current = true;
    setAt(to((e.target as HTMLElement).dataset.day ?? at));
  };

  return (
    <div className="dy-month" data-testid="small-month">
      <div className="dy-month-head">
        <IconButton icon={ChevronLeft} label="Previous month" onClick={() => setAt(addMonths(at, -1))} />
        <span aria-live="polite">{monthTitle(at)}</span>
        <IconButton icon={ChevronRight} label="Next month" onClick={() => setAt(addMonths(at, 1))} />
      </div>
      <div ref={grid} className="dy-month-grid" role="group" aria-label={monthTitle(at)} onKeyDown={onKeyDown}>
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
          <span key={d} aria-hidden>
            {d}
          </span>
        ))}
        {days.map((d) => {
          const look = {
            'data-day': d,
            'data-out': !sameMonth(d, at) || undefined,
            'data-today': d === now || undefined,
            'data-on': d === day || undefined,
            'data-busy': busy.has(d) || undefined,
            'aria-label': `${fullDay(d)}${d === now ? ', today' : ''}${busy.has(d) ? ', has something on it' : ''}`,
            tabIndex: d === at ? 0 : -1,
          };
          return onPick ? (
            <button key={d} type="button" {...look} aria-pressed={d === day} onClick={() => onPick(d)}>
              {dayNumber(d)}
            </button>
          ) : (
            <RefLink key={d} to={`day:${d}`} {...look}>
              {dayNumber(d)}
            </RefLink>
          );
        })}
      </div>
    </div>
  );
}
