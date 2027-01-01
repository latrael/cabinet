import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openSearchPanel } from '@codemirror/search';
import { Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { dayTitle, isDay } from '@cabinet/core/days';
import { ConflictDialog } from '../components/ConflictDialog.tsx';
import { Editor } from '../editor/Editor.tsx';
import type { OpenLink } from '../editor/live.ts';
import type { Backlink } from '../lib/api.ts';
import { useKinds, useToday } from '../lib/base.ts';
import { itemInfo, useGo } from '../lib/go.tsx';
import { useNoteActions } from '../notes/actions.ts';
import { useNoteText } from '../notes/useNoteText.ts';
import { Button, RefRow } from '../ui/ui.tsx';
import { weekdayName } from './dates.ts';
import { editsTo, mergeText } from './merge.ts';
import { useDayItem } from './useDayItem.ts';
import { useWritingToday } from './useWritingToday.ts';
import './days.css';

interface DayNoteProps {
  day: string;
  placeholder?: string;
  /** Also list what links to this day, under the note. */
  links?: boolean;
}

/** A day's note, to read and write in place: on its own page and on Home. It is only made once something is typed. */
export function DayNote({ day, ...rest }: DayNoteProps) {
  const box = useRef<HTMLDivElement>(null);
  const now = useToday();
  const writing = useWritingToday(box);
  const shown = day === now ? writing.day : day;
  return (
    <div ref={box} className="dy-note" data-testid="day-note" data-day={shown}>
      {shown !== day && <StillWriting day={shown} now={now} onLeave={writing.leave} />}
      <OpenNote key={shown} day={shown} {...rest} />
    </div>
  );
}

/** It is past midnight and the page is still on the day being written in. */
export function StillWriting({ day, now, onLeave }: { day: string; now: string; onLeave: () => void }) {
  return (
    <div className="dy-still" role="status">
      <p>
        It’s {weekdayName(now)} now. What you are writing goes in the note for {weekdayName(day)}.
      </p>
      <Button onClick={onLeave}>Go to {weekdayName(now)}</Button>
    </div>
  );
}

function OpenNote({ day, ...rest }: DayNoteProps) {
  const it = useDayItem(day);
  if (it.data) return <NoteText day={day} it={it} {...rest} />;
  if (!it.query.isError) return <div className="dy-wait" role="status" aria-label="Opening the note" />;
  return (
    <div className="dy-still" role="alert">
      <p>Can’t reach your home server, so this note can’t be opened right now.</p>
      <Button onClick={() => void it.query.refetch()}>Try again</Button>
    </div>
  );
}

function NoteText({ day, it, placeholder = 'Write today’s note', links }: DayNoteProps & { it: ReturnType<typeof useDayItem> }) {
  const go = useGo();
  const actions = useNoteActions();
  const editor = useRef<EditorView | null>(null);
  // An empty last line is only worth keeping while the cursor may be on it.
  const merge = useCallback((base: string, mine: string, theirs: string) => mergeText(base, editor.current?.hasFocus ? mine : mine.replace(/\n+$/, ''), theirs), []);
  const note = useNoteText(it, { merge, also: it.noteId });

  const change = useRef(note.change);
  change.current = note.change;
  const [typed] = useState(() => [EditorView.updateListener.of((u) => u.docChanged && change.current(u.state.doc.toString(), u.startState.doc.toString()))]);

  // What others add goes into the editor here, before anything more can be typed, and undo leaves it alone: taking
  // back your own words must not take theirs out of the note. The editor itself only hears what it starts with.
  const [first] = useState(note.text);
  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    const was = view.state.doc.toString();
    if (was !== note.text) view.dispatch({ changes: editsTo(was, note.text), annotations: Transaction.addToHistory.of(false) });
  }, [note.text]);

  const open = useCallback<OpenLink>(
    (target, opts) => {
      // A day can be linked before it has a note.
      if (isDay(target)) go(`day:${target}`, opts.newTab ? 'tab' : undefined, { heading: opts.heading });
      else void actions.follow(target, opts);
    },
    [actions, go],
  );

  useEffect(() => {
    const onFind = (e: Event) => {
      if (!editor.current?.hasFocus) return;
      e.preventDefault();
      openSearchPanel(editor.current);
    };
    window.addEventListener('cabinet:find', onFind);
    return () => window.removeEventListener('cabinet:find', onFind);
  }, []);

  return (
    <>
      <div data-dropzone>
        <Editor live value={first} extensions={typed} onSave={() => void note.save()} placeholder={placeholder} excludeId={it.noteId} ariaLabel={`Note for ${dayTitle(day)}`} title={dayTitle(day)} onOpenLink={open} onView={(v) => (editor.current = v)} />
      </div>
      {note.state === 'offline' && (
        <p className="dy-offline" role="status">
          Your home server doesn’t answer. What you wrote is kept on this device and sent when it does.
        </p>
      )}
      {links && <DayLinks links={it.data!.backlinks} />}
      <ConflictDialog conflict={it.conflict} onResolve={note.resolve} />
    </>
  );
}

/** What has `[[2026-12-31]]` in it. */
function DayLinks({ links }: { links: Backlink[] }) {
  const kinds = useKinds();
  const from = links.filter((l, i) => links.findIndex((x) => x.sourceId === l.sourceId) === i);
  if (!from.length) return null;
  return (
    <section className="dy-links" aria-label="Links to this day">
      <h2 className="dy-head">Links to this day</h2>
      {from.map((l) => (
        <RefRow key={l.sourceId} info={itemInfo(l.item, kinds)} className="dy-row" />
      ))}
    </section>
  );
}
