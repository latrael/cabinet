import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Files, Search } from 'lucide-react';
import { tasksQuery, useKinds, useToday, type TaskView } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { useTyped } from '../kinds/useTyped.ts';
import { useSteps } from '../kinds/Views.tsx';
import { Button, Empty, Segmented, Tile } from '../ui/ui.tsx';
import { groupTasks, look, matchesTask, rowsOf, taskKey, WHENS, type Group, type Row, type Visit } from './groups.ts';
import { pageName, TaskAdd, TaskRow } from './TaskRow.tsx';
import '../kinds/kinds.css';
import './tasks.css';

type By = 'date' | 'page';
interface TaskSearch {
  new?: 1;
  view?: string;
  q?: string;
}

/** How many are shown before you ask for all of them. What has a date is what you came for, so that is always all there. */
const SOME = { none: 8, page: 5, pages: 12, found: 60 };

/** `/tasks`: every checkbox in your notes. */
export function TasksPage() {
  const search = useSearch({ from: '/tasks' });
  const navigate = useNavigate({ from: '/tasks' });
  const set = useCallback((patch: TaskSearch) => void navigate({ search: (s: TaskSearch) => ({ ...s, ...patch }), replace: true, resetScroll: false }), [navigate]);
  const [typed, setTyped] = useTyped(search.q ?? '', useCallback((q: string) => set({ q: q.trim() ? q : undefined }), [set]));
  const words = useDeferredValue(typed.trim());
  const by: By = search.view === 'page' ? 'page' : 'date';
  const now = useToday();
  const list = useQuery(tasksQuery);

  const rows = useMemo(() => rowsOf(list.data ?? []), [list.data]);
  const [visit] = useState<Visit>(() => ({ open: new Set(), changed: new Map() }));
  useEffect(() => look(visit, rows), [rows, visit]);
  const { groups, done } = useMemo(() => groupTasks(words ? rows.filter((r) => matchesTask(r.task, words)) : rows, by, now, visit), [by, now, rows, visit, words]);
  const open = useMemo(() => rows.filter((r) => !r.task.done).length, [rows]);

  // "New task" can be pressed while this page is open already, so it is taken out of the address again.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!search.new) return;
    input.current?.focus();
    set({ new: undefined });
  }, [search.new, set]);

  const body = useRef<HTMLDivElement>(null);
  /** A task with new words is a new line. The cursor goes back to it. */
  const reworded = useRef<string | null>(null);
  useEffect(() => {
    if (!reworded.current) return;
    const row = [...(body.current?.querySelectorAll<HTMLElement>('[data-task]') ?? [])].find((r) => r.dataset.task === reworded.current);
    reworded.current = null;
    row?.querySelector<HTMLElement>('.ui-check')?.focus();
  });

  /** Up and down go from box to box. */
  const step = (e: KeyboardEvent) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.metaKey || e.altKey || !(e.target instanceof HTMLElement) || !e.target.matches('.tk-row > .ui-check, .tk-add > input')) return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('.tk-add > input, .tk-row > .ui-check')];
    const to = stops[stops.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!to) return;
    e.preventDefault();
    to.focus();
  };

  const onReworded = useCallback((key: string) => void (reworded.current = key), []);
  const line = (r: Row, from: boolean) => <Line key={r.key} id={r.key} task={r.task} from={from} onReworded={onReworded} />;

  let content: ReactNode = null;
  if (list.isError && !list.data) {
    content = (
      <Empty title="Couldn’t get your tasks">
        {list.error.message}
        <div className="kd-empty-acts">
          <Button onClick={() => void list.refetch()}>Try again</Button>
        </div>
      </Empty>
    );
  } else if (list.data && words && !groups.length && !done.length) {
    content = (
      <Empty title="No task like that">
        Try fewer words. Tasks are also found by the page they are in.
        <div className="kd-empty-acts">
          <Button onClick={() => setTyped('')}>Show all tasks</Button>
        </div>
      </Empty>
    );
  } else if (list.data) {
    content = (
      <>
        {!groups.length && !words && (
          <Empty title={done.length ? 'Nothing left to do' : 'No tasks yet'}>
            Write one above, or type <code>- [ ]</code> in any note.
          </Empty>
        )}
        {by === 'date' ? <ByDate groups={groups} all={!!words} line={line} /> : <ByPage key={words} groups={groups} all={!!words} now={now} line={line} />}
        {done.length > 0 && <Done rows={done} line={line} />}
      </>
    );
  }

  return (
    <div className="kd" data-testid="tasks-page">
      <header className="kd-head tk-head">
        <Tile icon="circle-check" color="red" size="lg" />
        <h1>Tasks</h1>
        {open > 0 && <span className="tk-count">{open} open</span>}
        <label className="ui-group kd-find">
          <Search strokeWidth={1.8} aria-hidden />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && typed && (e.stopPropagation(), setTyped(''))} placeholder="Filter" aria-label="Filter tasks" />
        </label>
        <Segmented
          label="Grouped by"
          value={by}
          options={[
            { value: 'date', label: 'By day', icon: CalendarDays },
            { value: 'page', label: 'By page', icon: Files },
          ]}
          onChange={(v: By) => set({ view: v === 'page' ? v : undefined })}
        />
      </header>
      <div ref={body} className="sh-scroll kd-body" data-scroll-restoration-id="tasks">
        <div className="tk-page" onKeyDown={step}>
          <TaskAdd inputRef={input} dated placeholder="Add a task to today’s note" />
          {content}
        </div>
      </div>
    </div>
  );
}

/** Hundreds of these can be open at once; ticking one draws only that one again. */
const Line = memo(function Line({ id, task, from, onReworded }: { id: string; task: TaskView; from: boolean; onReworded: (key: string) => void }) {
  return (
    <div data-task={id} role="listitem">
      <TaskRow task={task} from={from} full onReworded={(text) => onReworded(taskKey({ itemId: task.itemId, text }))} />
    </div>
  );
});
type Draw = (row: Row, from: boolean) => ReactNode;

/** The rest of a group, when it was asked for. */
const More = ({ n, what, onMore }: { n: number; what?: string; onMore: () => void }) =>
  n > 0 ? (
    <button type="button" className="tk-more" onClick={onMore}>
      Show {n} more{what ? ` ${what}` : ''}
    </button>
  ) : null;

/** Days in one list, so a task that gets another day moves there with the cursor still on it. */
function ByDate({ groups, all, line }: { groups: Group[]; all: boolean; line: Draw }) {
  const [asked, setAsked] = useState(false);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  let left = useSteps('tasks', total);
  return (
    <div className="tk-list" role="list" aria-label="Tasks by day">
      {WHENS.flatMap(({ id }) => {
        const g = groups.find((x) => x.id === id);
        if (!g) return [];
        const some = id === 'none' && !asked ? (all ? SOME.found : SOME.none) : Infinity;
        // One over the limit is shown too: a button for it would take as much room.
        const shown = g.rows.length <= some + 1 ? g.rows : g.rows.slice(0, some);
        const drawn = shown.slice(0, Math.max(0, left));
        left -= shown.length;
        return [
          <h2 key={id} data-when={id}>
            {g.title} <small>{g.rows.length}</small>
          </h2>,
          ...drawn.map((r) => line(r, true)),
          <More key={`${id}+`} n={g.rows.length - shown.length} what="without a date" onMore={() => setAsked(true)} />,
        ];
      })}
    </div>
  );
}

function ByPage({ groups, all, now, line }: { groups: Group[]; all: boolean; now: string; line: Draw }) {
  const [asked, setAsked] = useState(all);
  const pages = groups.length <= SOME.pages + 1 || asked ? groups : groups.slice(0, SOME.pages);
  const n = useSteps('task pages', pages.length);
  return (
    <>
      {pages.slice(0, n).map((g) => (
        <Page key={g.id} group={g} all={all} now={now} line={line} />
      ))}
      <More n={groups.length - pages.length} what="pages" onMore={() => setAsked(true)} />
    </>
  );
}

function Page({ group, all, now, line }: { group: Group; all: boolean; now: string; line: Draw }) {
  const [asked, setAsked] = useState(all);
  const info = itemInfo(group.item!, useKinds());
  const shown = group.rows.length <= SOME.page + 1 || asked ? group.rows : group.rows.slice(0, SOME.page);
  return (
    <section className="tk-list" aria-label={info.title}>
      <h2>
        <RefLink to={info.ref} item={group.item}>
          <Tile icon={info.icon} color={info.color} />
          <span>{pageName(group.item!, info.title, now)}</span>
        </RefLink>
        <small>{group.rows.length}</small>
      </h2>
      <div role="list">{shown.map((r) => line(r, false))}</div>
      <More n={group.rows.length - shown.length} onMore={() => setAsked(true)} />
    </section>
  );
}

/** What was ticked before, folded away. The server sends those of notes that changed in the last two weeks. */
function Done({ rows, line }: { rows: Row[]; line: Draw }) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const shown = asked ? rows : rows.slice(0, 30);
  return (
    <section className="tk-list tk-done">
      <h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} title="In notes that changed in the last two weeks">
          <ChevronRight strokeWidth={1.8} aria-hidden />
          Done lately
        </button>
        <small>{rows.length}</small>
      </h2>
      {open && (
        <>
          <div role="list">{shown.map((r) => line(r, true))}</div>
          <More n={rows.length - shown.length} onMore={() => setAsked(true)} />
        </>
      )}
    </section>
  );
}
