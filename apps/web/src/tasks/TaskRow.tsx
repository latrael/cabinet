import { useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Pencil } from 'lucide-react';
import { isDay } from '@cabinet/core/days';
import { DAY_KIND } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { addTask, changeTask, today, useKinds, useToday, type TaskView } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { toast } from '../lib/store.ts';
import { IconButton, TaskCheck, Tile } from '../ui/ui.tsx';
import { InlineText } from './InlineText.tsx';
import { dueLabel, isLate, takeDue } from './when.ts';
import { WhenMenu } from './When.tsx';
import './tasks.css';

export { dueLabel, isLate } from './when.ts';

/** What a page is called next to a task. A daily note is its day. */
export function pageName(item: ItemSummary, title: string, now: string): string {
  if (item.kind !== DAY_KIND || !isDay(item.slug)) return title;
  const day = dueLabel(item.slug, now);
  return /^(Today|Yesterday)$/.test(day) ? `${day}’s note` : day;
}

function From({ item, now }: { item: ItemSummary; now: string }) {
  const info = itemInfo(item, useKinds());
  return (
    <RefLink to={info.ref} item={item} className="ui-chip" title={item.title}>
      <Tile icon={info.icon} color={info.color} size="xs" />
      <span>{pageName(item, info.title, now)}</span>
    </RefLink>
  );
}

/**
 * One task on a line: its box, its text, when it is due. `from` also shows the page it is written in.
 * With `full` its words and its day can be changed right there; `onReworded` hears the new words when that ended with Enter.
 */
export function TaskRow({ task, from, full, onReworded }: { task: TaskView; from?: boolean; full?: boolean; onReworded?: (text: string) => void }) {
  const qc = useQueryClient();
  const now = useToday();
  const row = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const late = isLate(task, now) || undefined;

  const box = () => row.current?.querySelector<HTMLElement>('.ui-check')?.focus();
  const reword = (typed: string, entered: boolean) => {
    setEditing(false);
    const { text, due } = takeDue(typed, now);
    if (!text || (text === task.text && !due)) return entered && box();
    void changeTask(qc, task, { text, due });
    if (entered) onReworded?.(text);
  };

  return (
    <div
      ref={row}
      className="tk-row"
      data-done={task.done || undefined}
      data-full={full || undefined}
      onKeyDown={(e) => {
        // Space ticks it, Enter goes into its words.
        if (!full || editing || e.key !== 'Enter' || !(e.target as Element).matches('.ui-check')) return;
        e.preventDefault();
        setEditing(true);
      }}
    >
      <TaskCheck task={task} />
      {editing ? (
        <Words text={task.text} onSave={reword} onCancel={() => (setEditing(false), box())} />
      ) : (
        // The pencil does the same for who can't click on words.
        <span className="tk-text" onClick={(e) => full && !(e.target as Element).closest('a') && !getSelection()?.toString() && setEditing(true)}>
          <InlineText text={task.text} />
        </span>
      )}
      {full && !editing && <IconButton icon={Pencil} label="Edit" className="tk-act" onClick={() => setEditing(true)} />}
      {from && <From item={task.item} now={now} />}
      {full ? (
        <WhenMenu due={task.due} onPick={(due) => void changeTask(qc, task, { due })}>
          {task.due ? (
            <button type="button" className="tk-due" data-late={late} title="Change the day" aria-label={`Due ${dueLabel(task.due, now)}, change it`}>
              {dueLabel(task.due, now)}
            </button>
          ) : (
            <IconButton icon={CalendarPlus} label="Set a day" className="tk-act" />
          )}
        </WhenMenu>
      ) : (
        task.due && (
          <span className="tk-due" data-late={late}>
            {dueLabel(task.due, now)}
          </span>
        )
      )}
    </div>
  );
}

/** The words of a task while they are changed. Enter or a click elsewhere saves, Escape leaves it as it was. */
function Words({ text, onSave, onCancel }: { text: string; onSave: (text: string, entered: boolean) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(text);
  const over = useRef(false);
  const end = (run: () => void) => {
    if (over.current) return;
    over.current = true;
    run();
  };
  return (
    <textarea
      className="tk-words"
      rows={1}
      value={typed}
      autoFocus
      aria-label="What to do"
      onFocus={(e) => e.target.setSelectionRange(typed.length, typed.length)}
      onChange={(e) => setTyped(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => end(() => onSave(typed, false))}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          end(() => onSave(typed, true));
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          end(onCancel);
        }
      }}
    />
  );
}

/**
 * A line to write a new task on. It goes in `itemId` or `day`, or else in today's note. `due:fri` in the text sets
 * its day; `dated` also shows a button for that.
 */
export function TaskAdd({ itemId, day, autoFocus, placeholder = 'Add a task', dated, inputRef }: { itemId?: string; day?: string; autoFocus?: boolean; placeholder?: string; dated?: boolean; inputRef?: Ref<HTMLInputElement> }) {
  const now = useToday();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const typed = takeDue(text, now);
  const due = typed.due ?? picked ?? undefined;
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className="tk-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!typed.text) return;
        setText('');
        setPicked(null);
        addTask({ text: typed.text, due, itemId, day: itemId ? undefined : (day ?? today()) }).catch((err: Error) => {
          // What was typed comes back, unless the next one is being typed already.
          setText((t) => t || text);
          setPicked((p) => p ?? picked);
          toast(`Couldn’t add that: ${err.message}`, { tone: 'error' });
        });
      }}
    >
      <span className="ui-check" aria-hidden />
      <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} />
      {dated ? (
        <WhenMenu
          due={due}
          onPick={(d) => {
            setPicked(d);
            setText(typed.text);
          }}
          onClosed={() => form.current?.querySelector('input')?.focus()}
        >
          {due ? (
            <button type="button" className="tk-due" aria-label={`Due ${dueLabel(due, now)}, change it`}>
              {dueLabel(due, now)}
            </button>
          ) : (
            <IconButton icon={CalendarPlus} label="Set a day" />
          )}
        </WhenMenu>
      ) : (
        typed.due && <span className="tk-due">{dueLabel(typed.due, now)}</span>
      )}
    </form>
  );
}
