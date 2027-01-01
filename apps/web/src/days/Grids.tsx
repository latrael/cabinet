// A week and a month of days: what was written, what is due and what was made.
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import type { ItemSummary } from '@cabinet/core/types';
import { daysQuery, useKinds, useToday, type DayView, type TaskView } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { dayNumber, fullDay, monthGrid, sameMonth, weekdayShort, weekOf } from './dates.ts';

function useDays(days: string[]): (day: string) => DayView | undefined {
  const data = useQuery(daysQuery(days[0], days.at(-1)!)).data;
  return (day) => data?.find((d) => d.day === day);
}

function ItemLine({ item }: { item: ItemSummary }) {
  const info = itemInfo(item, useKinds());
  return (
    <RefLink to={info.ref} item={item} className={`dy-line c-${info.color}`} title={info.title}>
      {info.title}
    </RefLink>
  );
}

/** A task due that day. It opens the page it is written in. */
function TaskLine({ task }: { task: TaskView }) {
  const info = itemInfo(task.item, useKinds());
  return (
    <RefLink to={info.ref} item={task.item} className="dy-line c-red" data-done={task.done || undefined} title={`${task.text}, in ${info.title}`}>
      <CircleCheck strokeWidth={2} aria-label="Task" />
      {task.text}
    </RefLink>
  );
}

const MOST = 30;

export function WeekView({ day }: { day: string }) {
  const now = useToday();
  const days = weekOf(day);
  const on = useDays(days);
  return (
    <div className="dy-week" data-scroll-restoration-id="week">
      {days.map((d) => {
        const { note, due = [], made = [] } = on(d) ?? {};
        const lines = [...due.map((t) => <TaskLine key={`${t.itemId}:${t.line}`} task={t} />), ...made.map((i) => <ItemLine key={i.id} item={i} />)];
        return (
          <section key={d} aria-label={fullDay(d)} data-day={d} data-today={d === now || undefined}>
            <RefLink to={`day:${d}`} className="dy-week-day" draggable={false}>
              <span>{weekdayShort(d)}</span>
              <b>{dayNumber(d)}</b>
            </RefLink>
            <div className="dy-week-lines">
              {note && (
                <RefLink to={`day:${d}`} item={note} className="dy-line dy-line-note c-pink">
                  {note.excerpt || 'Daily note'}
                </RefLink>
              )}
              {lines.slice(0, MOST)}
              {lines.length > MOST && <small>{lines.length - MOST} more</small>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** What is above the lines of a day in the month, and how high a line is with its gap: words, or only a colour when it is narrow. */
const TOP = 34;
const LINE = 22;
const BAR = 7;
const NARROW = 620;

export function MonthView({ day }: { day: string }) {
  const now = useToday();
  const days = monthGrid(day);
  const weeks = days.length / 7;
  const on = useDays(days);
  const grid = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(3);

  // As many lines as the height of a day has room for.
  useLayoutEffect(() => {
    const el = grid.current!;
    const measure = () => setFits(Math.max(1, Math.floor(((el.querySelector('section')?.clientHeight ?? 0) - TOP) / (el.clientWidth > NARROW ? LINE : BAR))));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [weeks]);

  return (
    <div className="dy-weeks" data-scroll-restoration-id="month">
      <div ref={grid} className="dy-weeks-grid" style={{ '--weeks': weeks } as CSSProperties}>
        {days.slice(0, 7).map((d) => (
          <span key={d} aria-hidden>
            {weekdayShort(d)}
          </span>
        ))}
        {days.map((d) => {
          const { note, due = [], made = [] } = on(d) ?? {};
          const lines = [
            note && (
              <RefLink key="note" to={`day:${d}`} item={note} className="dy-line c-pink" title={note.excerpt}>
                Daily note
              </RefLink>
            ),
            ...due.map((t) => <TaskLine key={`${t.itemId}:${t.line}`} task={t} />),
            ...made.map((i) => <ItemLine key={i.id} item={i} />),
          ].filter(Boolean);
          const shown = lines.length > fits ? fits - 1 : lines.length;
          return (
            <section key={d} aria-label={fullDay(d)} data-day={d} data-out={!sameMonth(d, day) || undefined} data-today={d === now || undefined}>
              <RefLink to={`day:${d}`} className="dy-weeks-day" draggable={false} aria-label={fullDay(d)}>
                {dayNumber(d)}
              </RefLink>
              {lines.slice(0, shown)}
              {lines.length > shown && <small>{shown ? `${lines.length - shown} more` : `${lines.length} things`}</small>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
