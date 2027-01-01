import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Popover } from 'radix-ui';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, isDay, weekNumber } from '@cabinet/core/days';
import { today, useToday } from '../lib/base.ts';
import { Button, Empty, IconButton, Segmented } from '../ui/ui.tsx';
import { monthTitle, step, weekTitle, type View } from './dates.ts';
import { StillWriting } from './DayNote.tsx';
import { DayView } from './DayView.tsx';
import { Month } from './Month.tsx';
import { MonthView, WeekView } from './Grids.tsx';
import { isTyping, useWritingToday } from './useWritingToday.ts';
import './days.css';

const VIEWS = [
  { value: 'month', label: 'Month' },
  { value: 'week', label: 'Week' },
  { value: 'day', label: 'Day' },
] as const;

/** Open a day, its week or its month. */
function useOpenDay() {
  const navigate = useNavigate();
  return useCallback(
    (day: string, view: View) => {
      const search = view === 'day' ? {} : { view };
      void (day === today() ? navigate({ to: '/today', search }) : navigate({ to: '/day/$date', params: { date: day }, search }));
    },
    [navigate],
  );
}

/** `/today` and `/day/$date`, with `?view=week` or `?view=month`. */
export function DayPage() {
  const { date } = useParams({ strict: false }) as { date?: string };
  const { view = 'day' } = useSearch({ strict: false }) as { view?: View };
  const now = useToday();
  const page = useRef<HTMLDivElement>(null);
  const writing = useWritingToday(page);
  const day = date ?? writing.day;
  const open = useOpenDay();
  const valid = isDay(day);

  // The arrows and T, as long as nothing is being typed and nothing else wants them.
  useEffect(() => {
    if (!valid) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping() || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const to = e.key === 'ArrowLeft' ? step(day, view, -1) : e.key === 'ArrowRight' ? step(day, view, 1) : e.key.toLowerCase() === 't' ? today() : null;
      if (!to) return;
      e.preventDefault();
      open(to, view);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [day, open, valid, view]);

  if (!valid) {
    return (
      <Empty title="There is no such day">
        <p className="mb-3">A day is written like {now}.</p>
        <Button onClick={() => open(now, view)}>Go to today</Button>
      </Empty>
    );
  }
  return (
    <div ref={page} className="dy" data-view={view} data-testid="day-page" data-day={day}>
      <header className="dy-bar">
        <div className="dy-bar-title">
          {view === 'month' && <h1>{monthTitle(day)}</h1>}
          {view === 'week' && (
            <>
              <h1>{weekTitle(day)}</h1>
              <span>Week {weekNumber(day)}</span>
            </>
          )}
        </div>
        <Segmented label="Show" value={view} options={VIEWS} onChange={(v) => open(day, v)} />
        <div className="dy-bar-end">
          <PickDay day={day} onPick={(d) => open(d, view)} />
          <div className="ui-group">
            <IconButton icon={ChevronLeft} label={view === 'day' ? 'Previous day' : `Previous ${view}`} onClick={() => open(step(day, view, -1), view)} />
            <button type="button" className="dy-now" onClick={() => open(now, view)} title="Go to today (T)">
              Today
            </button>
            <IconButton icon={ChevronRight} label={view === 'day' ? 'Next day' : `Next ${view}`} onClick={() => open(step(day, view, 1), view)} />
          </div>
        </div>
      </header>
      {!date && day !== now && (
        <div className="dy-still-bar">
          <StillWriting day={day} now={now} onLeave={writing.leave} />
        </div>
      )}
      {view === 'month' ? <MonthView day={day} /> : view === 'week' ? <WeekView day={day} /> : <DayView day={day} />}
    </div>
  );
}

/** The month behind a button, and a field for a day further away. */
function PickDay({ day, onPick }: { day: string; onPick: (day: string) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(day);
  const pick = (d: string) => {
    setOpen(false);
    onPick(d);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setTyped(day);
      }}
    >
      <Popover.Trigger asChild>
        <Button icon={Calendar} aria-label="Pick a day" title="Pick a day" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="ui-pop dy-pick" align="end" sideOffset={6} collisionPadding={8} aria-label="Pick a day">
          <Month day={day} onPick={pick} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isDay(typed)) pick(typed);
            }}
          >
            <input type="date" className="field" value={typed} min="1000-01-01" max={addDays(today(), 36_500)} onChange={(e) => setTyped(e.target.value)} aria-label="Date" />
            <Button type="submit">Go</Button>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
