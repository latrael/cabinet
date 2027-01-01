import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, dayTitle, weekday, weekNumber } from '@cabinet/core/days';
import { DAY_KIND, NOTE_KIND, type Color } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { dayQuery, deckQuery, ofKindQuery, tasksQuery, useKinds, useToday, type TaskView } from '../lib/base.ts';
import { itemInfo, RefLink, refOf, useMake } from '../lib/go.tsx';
import { dueLabel, isLate, TaskAdd, TaskRow } from '../tasks/TaskRow.tsx';
import { RightClick } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Mention, RefRow, TaskCheck, Tile } from '../ui/ui.tsx';
import { comingUp } from './coming.ts';
import { shortDay, weekdayName, weekdayShort } from './dates.ts';
import { DayNote } from './DayNote.tsx';
import { Left } from './Left.tsx';
import { leftOver } from './leftover.ts';
import { Month } from './Month.tsx';

const WEEKDAYS: Color[] = ['blue', 'teal', 'green', 'orange', 'gold', 'red', 'purple'];
const TABS = [
  { value: 'all', label: 'All' },
  { value: 'note', label: 'Note' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'made', label: 'Made this day' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const taskKey = (t: TaskView) => `${t.itemId}:${t.line}:${t.text}`;

/** The day's tasks: due then, and written in its note. Today also has the ones that are late. */
function useDayTasks(day: string, now: string) {
  const data = useQuery(dayQuery(day)).data;
  const all = useQuery(tasksQuery).data ?? [];
  // A box just ticked shows in the big list first.
  const current = (t: TaskView) => all.find((x) => x.itemId === t.itemId && x.line === t.line && x.text === t.text) ?? t;
  const late = day === now ? all.filter((t) => isLate(t, now)) : [];
  const due = [...late, ...(data?.due ?? []).map(current).filter((t) => !late.some((l) => taskKey(l) === taskKey(t)))];
  const written = (data?.tasks ?? []).map(current).filter((t) => !due.some((d) => taskKey(d) === taskKey(t)));
  return { due, written };
}

/** One day: what it was, its note, its tasks and what was made then. */
export function DayView({ day }: { day: string }) {
  const now = useToday();
  const [tab, setTab] = useState<Tab>('all');
  /** The day a new task was asked for on, and how often, so the cursor goes to the field again. */
  const [asked, setAsked] = useState({ day: '', n: 0 });
  const { made = [], changed = [], note } = useQuery(dayQuery(day)).data ?? {};
  const near = day === now ? 'Today' : day === addDays(now, -1) ? 'Yesterday' : day === addDays(now, 1) ? 'Tomorrow' : '';
  const placeholder = day === now ? 'Write about today. Type / for more, or [[ to link something.' : day < now ? 'Nothing was written this day. You still can.' : 'Write ahead for this day.';
  return (
    <div className="dy-day">
      <div className="dy-main sh-scroll" data-scroll-restoration-id="day">
        <div className="dy-page">
          <p className={`dy-weekday c-${WEEKDAYS[weekday(day)]}`}>
            {weekdayName(day)}
            {near && <span className={day === now ? 'c-pink' : 'c-gray'}>{near}</span>}
          </p>
          <div className="dy-date">
            <h1>{dayTitle(day)}</h1>
            <span>Week {weekNumber(day)}</span>
          </div>
          <MakeHere
            day={day}
            onTask={() => {
              setTab('tasks');
              setAsked({ day, n: asked.n + 1 });
            }}
          />
          <div className="dy-tabs" role="group" aria-label="Show">
            {TABS.map((t) => (
              <button key={t.value} type="button" className="ui-vtab" aria-pressed={tab === t.value} onClick={() => setTab(t.value)}>
                {t.label}
              </button>
            ))}
          </div>

          {/* The note stays as it is behind the other tabs: the cursor, undo, what isn't saved yet. */}
          <div hidden={tab === 'tasks' || tab === 'made'}>
            {day === now && <Left now={now} />}
            <DayNote key={day} day={day} placeholder={placeholder} links />
          </div>
          {tab === 'all' && <Cards day={day} items={[...made, ...changed]} noteId={note?.id} onMore={() => setTab('made')} />}
          {tab === 'tasks' && <DayTasks key={`${day}:${asked.n}`} day={day} focus={asked.day === day} />}
          {tab === 'made' && <Made made={made} changed={changed} day={day} />}
        </div>
      </div>
      <aside className="dy-side" aria-label="Around this day">
        <Month day={day} />
        <ComingUp day={day} />
        <LastNotes day={day} />
      </aside>
    </div>
  );
}

/** Make something from here. On another day than today it starts with a link to that day. */
function MakeHere({ day, onTask }: { day: string; onTask: () => void }) {
  const now = useToday();
  const make = useMake();
  const kinds = useKinds().filter((k) => k.id !== DAY_KIND);
  const note = kinds.filter((k) => k.id === NOTE_KIND);
  return (
    <div className="dy-make">
      <button type="button" onClick={onTask}>
        <Tile icon="circle-check" color="red" />
        Task
      </button>
      {[...note, ...kinds.filter((k) => k.id !== NOTE_KIND)].map((k) => (
        <button key={k.id} type="button" onClick={() => void make(k.id, day === now ? {} : { body: `[[${day}]]\n` })}>
          <Tile icon={k.icon} color={k.color} />
          {k.name}
        </button>
      ))}
    </div>
  );
}

const MENTIONS = 9;

/** Under the note: what to do next (today) or what was due, and what was worked on. */
function Cards({ day, items, noteId, onMore }: { day: string; items: ItemSummary[]; noteId?: string; onMore: () => void }) {
  const now = useToday();
  const isNow = day === now;
  const deck = useQuery({ ...deckQuery(30), enabled: isNow }).data ?? [];
  const { due } = useDayTasks(day, now);
  const left = leftOver(useQuery(tasksQuery).data ?? [], now).map(taskKey);
  // What is in this note, or in the line about the days before, is on the page already. From other daily notes only what has a date.
  const tasks = (isNow ? deck : due).filter((t) => t.itemId !== noteId && (t.item.kind !== DAY_KIND || (t.due && !(isNow && left.includes(taskKey(t)))))).slice(0, 6);
  if (!tasks.length && !items.length) return null;
  return (
    <div className="dy-cards">
      {tasks.length > 0 && (
        <section className="dy-card c-gold">
          <h2>{isNow ? 'On deck' : 'Due this day'}</h2>
          <div>
            {tasks.map((t) => (
              <div key={taskKey(t)} className="dy-card-task" data-done={t.done || undefined}>
                <TaskCheck task={t} />
                <RefLink to={refOf(t.item)} item={t.item} title={t.item.title}>
                  {t.text}
                </RefLink>
              </div>
            ))}
          </div>
        </section>
      )}
      {items.length > 0 && (
        <section className="dy-card c-blue">
          <h2>{isNow ? 'Worked on today' : 'Worked on this day'}</h2>
          <div>
            {items.slice(0, MENTIONS).map((i) => (
              <p key={i.id}>
                <Mention item={i} />
              </p>
            ))}
            {items.length > MENTIONS && (
              <button type="button" className="dy-quiet" onClick={onMore}>
                {items.length - MENTIONS} more
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function DayTasks({ day, focus }: { day: string; focus: boolean }) {
  const now = useToday();
  const { due, written } = useDayTasks(day, now);
  return (
    <div className="dy-tasks">
      {due.length > 0 && <h2 className="dy-head">{day === now ? 'Due' : 'Due this day'}</h2>}
      {due.map((t) => (
        <TaskRow key={taskKey(t)} task={t} from />
      ))}
      {due.length > 0 && <h2 className="dy-head">In the note</h2>}
      {written.map((t) => (
        <TaskRow key={taskKey(t)} task={t} />
      ))}
      <TaskAdd day={day} autoFocus={focus} placeholder="Add a task to this day’s note" />
    </div>
  );
}

const ROWS = 100;
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function Made({ made, changed, day }: { made: ItemSummary[]; changed: ItemSummary[]; day: string }) {
  const now = useToday();
  if (!made.length && !changed.length) return <p className="dy-nothing">{day > now ? 'This day is still to come.' : `Nothing was made or changed ${day === now ? 'yet today' : 'this day'}.`}</p>;
  return (
    <>
      <MadeList title="Made" items={made} at="created" />
      <MadeList title="Changed" items={changed} at="updated" />
    </>
  );
}

function MadeList({ title, items, at }: { title: string; items: ItemSummary[]; at: 'created' | 'updated' }) {
  const kinds = useKinds();
  const menu = useRefMenu();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <section>
      <h2 className="dy-head">{title}</h2>
      {(all ? items : items.slice(0, ROWS)).map((i) => {
        const info = itemInfo(i, kinds);
        return (
          <RightClick key={i.id} entries={menu(info)}>
            <div>
              <RefRow info={info} className="dy-row">
                <small>{info.kind?.name}</small>
                <small>{time(i[at])}</small>
              </RefRow>
            </div>
          </RightClick>
        );
      })}
      {!all && items.length > ROWS && (
        <button type="button" className="dy-quiet" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      )}
    </section>
  );
}

function Side({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Tasks with a date in the days ahead. On another day's page that includes what is due today. */
function ComingUp({ day }: { day: string }) {
  const now = useToday();
  const kinds = useKinds();
  const tasks = comingUp(useQuery(tasksQuery).data ?? [], now, { today: day !== now });
  return (
    <Side title="Coming up">
      {tasks.map((t) => (
        <RefLink key={taskKey(t)} to={itemInfo(t.item, kinds).ref} item={t.item} className={`dy-up c-${itemInfo(t.item, kinds).color}`} title={t.item.title}>
          <i />
          <span>{t.text}</span>
          <small>{dueLabel(t.due!, now)}</small>
        </RefLink>
      ))}
      {!tasks.length && <p>Tasks with a date show up here, such as “Call the framer due:{addDays(now, 3)}”.</p>}
    </Side>
  );
}

/** The daily notes before this one. */
function LastNotes({ day }: { day: string }) {
  const notes = (useQuery(ofKindQuery(DAY_KIND)).data ?? []).filter((n) => n.slug < day).sort((a, b) => b.slug.localeCompare(a.slug));
  if (!notes.length) return null;
  return (
    <Side title="Last notes">
      {notes.slice(0, 4).map((n) => (
        <RefLink key={n.id} to={`day:${n.slug}`} item={n} className="dy-last">
          <b>
            {weekdayShort(n.slug)}, {shortDay(n.slug)}
          </b>
          <span>{n.excerpt}</span>
        </RefLink>
      ))}
    </Side>
  );
}
