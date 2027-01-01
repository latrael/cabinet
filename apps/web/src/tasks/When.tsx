import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { Popover } from 'radix-ui';
import { addDays } from '@cabinet/core/days';
import { useToday } from '../lib/base.ts';
import { Month } from '../days/Month.tsx';
import { dueLabel, nextWeek, readWhen, shortDay, weekdayOf } from './when.ts';

/** Sets a task's day from any button: one of the usual ones, a day of the month, or typed the way you say it. */
export function WhenMenu({ due, onPick, onClosed, children }: { due?: string; onPick: (due: string | null) => void; /** Puts the cursor somewhere else than back on the button. */ onClosed?: () => void; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const pick = (day: string | null) => {
    setOpen(false);
    if (day !== (due ?? null)) onPick(day);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        {/* On a phone the keyboard would come up over the days. */}
        <Popover.Content
          className="ui-pop tk-when"
          align="end"
          sideOffset={5}
          collisionPadding={8}
          aria-label="When"
          onOpenAutoFocus={(e) => matchMedia('(hover: none)').matches && e.preventDefault()}
          onCloseAutoFocus={(e) => onClosed && (e.preventDefault(), onClosed())}
        >
          <Days due={due} onPick={pick} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Days({ due, onPick }: { due?: string; onPick: (due: string | null) => void }) {
  const now = useToday();
  const [typed, setTyped] = useState('');
  const read = readWhen(typed, now);
  const usual: Array<[label: string, day: string, hint: string]> = [
    ['Today', now, weekdayOf(now)],
    ['Tomorrow', addDays(now, 1), weekdayOf(addDays(now, 1))],
    ['Next week', nextWeek(now), shortDay(nextWeek(now))],
  ];
  const step = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, .ui-menu-item')];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    stops[(at + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length].focus();
  };
  return (
    <div onKeyDown={step}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // It opened from inside another form, which has nothing to do with this.
          e.stopPropagation();
          if (read) onPick(read);
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="fri, jan 12, march" aria-label="Type a day" autoComplete="off" />
        {typed.trim() && <small role="status">{read ? dueLabel(read, now) : 'No such day'}</small>}
      </form>
      {usual.map(([label, day, hint]) => (
        <button key={label} type="button" className="ui-menu-item" onClick={() => onPick(day)}>
          {label}
          <small>{hint}</small>
        </button>
      ))}
      <div className="tk-month">
        <Month day={due?.length === 10 ? due : now} onPick={onPick} />
      </div>
      {due && (
        <button type="button" className="ui-menu-item" onClick={() => onPick(null)}>
          No date
        </button>
      )}
    </div>
  );
}
