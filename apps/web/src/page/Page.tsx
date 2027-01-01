// The page of a thing, whatever it is: cover, fields, kind, title, tags, its text (`children`), tasks and links.
// The same page in full and beside another one (`beside`).
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Archive, ArchiveRestore, ArrowUpRight, Check, ChevronRight, CircleCheck, Columns2, Copy, Image as ImageIcon, Inbox, List, MoveVertical, PanelLeft, Pin, PinOff } from 'lucide-react';
import { groupField } from '@cabinet/core/kinds';
import { parseTasks } from '@cabinet/core/tasks';
import { isSourceType } from '@cabinet/core/types';
import { ConflictDialog } from '../components/ConflictDialog.tsx';
import { TagLine } from '../components/TagInput.tsx';
import type { TaskView } from '../lib/base.ts';
import { usePins } from '../lib/base.ts';
import { activeHref, refHref, refOf } from '../lib/go.tsx';
import { NO_COVER } from '../lib/pictures.ts';
import { toast } from '../lib/store.ts';
import { useNoteActions } from '../notes/actions.ts';
import type { SaveState } from '../notes/useNoteText.ts';
import { closeBeside, openBeside } from '../shell/beside.ts';
import { closeTabs, getTabs, setTabs } from '../shell/tabs.ts';
import { TaskAdd, TaskRow } from '../tasks/TaskRow.tsx';
import type { MenuEntry } from '../ui/menus.tsx';
import { PicturePicker } from '../ui/PicturePicker.tsx';
import { Button } from '../ui/ui.tsx';
import { Facts } from './Facts.tsx';
import { fieldsInShort, KindFields } from './Fields.tsx';
import { Cover, KindMenu, StageMenu, TitleField } from './Head.tsx';
import { PageLinks, Suggestions } from './Links.tsx';
import { useFieldsShown, useNarrow, usePage, type It, type NoteText, type PageModel } from './model.ts';
import { Gone } from './Gone.tsx';
import { PageMenu } from './PageMenu.tsx';
import './page.css';

const STATUS: Record<SaveState, string> = {
  idle: '',
  unsaved: 'Not saved yet',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline, kept on this device',
  gone: 'Deleted, kept on this device',
};

export type PageTab = 'page' | 'tasks';

interface PageProps {
  it: It;
  note: NoteText;
  /** Its text, or the tasks in it. */
  tab: PageTab;
  onTab: (tab: PageTab) => void;
  /** In the panel beside the main sheet: one column, the fields folded into a line. */
  beside?: boolean;
  /** On screen. Notes in other tabs stay as they are, out of sight. */
  active?: boolean;
  /** The page scrolls back to where it was when you come back to it (not needed for one that is kept open). */
  restore?: boolean;
  /** At the left over the page, after the one for the fields. */
  start?: ReactNode;
  /** At the right over the page, before "…". */
  buttons?: ReactNode;
  /** First in the "…" menu, and with filing and archiving. */
  menu?: MenuEntry[];
  filing?: MenuEntry[];
  /** Under the fields: the headings of the text. */
  outline?: ReactNode;
  /** Under the title: where it comes from. */
  byline?: ReactNode;
  /** In the corner at the bottom, next to "Saved". */
  foot?: ReactNode;
  titleRef: RefObject<HTMLTextAreaElement | null>;
  /** Enter in the title. */
  onEnter: () => void;
  children: ReactNode;
}

export function Page({ it, note, tab, onTab, beside = false, active = true, restore, start, buttons, menu = [], filing = [], outline, byline, foot, titleRef, onEnter, children }: PageProps) {
  const page = usePage(it);
  const { item, summary, kind, cover, set } = page;
  const root = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(root, 500);
  const [shown, setShown] = useFieldsShown();
  const [moving, setMoving] = useState(false);
  const entries = usePageEntries(page, !beside && !narrow);
  const actions = useNoteActions();

  const tasks = useMemo(() => parseTasks(note.text, isSourceType(item.type)), [note.text, item.type]);
  const done = tasks.filter((t) => t.done).length;
  // Kinds with stages are things you work on, so they have a place for tasks before there are any.
  const hasTasks = tasks.length > 0 || (!beside && !!groupField(kind));
  const showing = hasTasks ? tab : 'page';

  const folded = beside || narrow;
  const aside = !folded && shown;
  const y = Number((item.frontmatter as Record<string, unknown>).cover_y ?? NaN);
  const coverY = Number.isFinite(y) ? y : undefined;

  const setTags = (next: string[]) => {
    const added = next.filter((t) => !item.tags.includes(t));
    // On top of what is there now, so two quick changes don't undo each other.
    set((now) => {
      const kept = (Array.isArray(now.tags) ? now.tags.map(String) : []).filter((t) => next.includes(t) || !item.tags.includes(t));
      return { tags: [...kept, ...added.filter((t) => !kept.includes(t))] };
    });
  };
  const remove = () => void actions.removeNote(item.id, item.title).then((gone) => gone && beside && closeBeside());

  const fields = (
    <>
      <KindFields page={page} />
      <Facts page={page} tasks={{ done, all: tasks.length }} onTasks={() => onTab('tasks')} />
      {outline}
    </>
  );
  const picker = (
    <PicturePicker value={summary.cover} onPick={(src) => set({ cover: src, cover_y: null })} onRemove={cover ? () => set({ cover: kind.covers || item.type === 'image' ? NO_COVER : null, cover_y: null }) : undefined}>
      <Button icon={ImageIcon} aria-label={cover ? 'Change cover' : 'Add a cover'} title={cover ? 'Change cover' : 'Add a cover'} />
    </PicturePicker>
  );
  const more = (
    <PageMenu
      item={item}
      quiet={beside}
      onDelete={remove}
      entries={[
        ...menu,
        !folded && { label: shown ? 'Hide fields' : 'Show fields', icon: PanelLeft, run: () => setShown(!shown) },
        !beside && !!cover && { label: 'Move the cover', icon: MoveVertical, run: () => setMoving(true) },
        'line',
        ...entries,
        'line',
        ...filing,
        item.status !== 'inbox' && item.type !== 'note' && { label: 'Move to inbox', icon: Inbox, run: () => set({ status: 'inbox' }) },
        item.status === 'inbox' && { label: 'File in library', icon: Check, run: () => set({ status: 'library' }) },
        item.status === 'archived' ? { label: 'Unarchive', icon: ArchiveRestore, run: () => set({ status: 'library' }) } : { label: 'Archive', icon: Archive, run: () => set({ status: 'archived' }) },
      ]}
    />
  );

  const text = (
    <>
      <header className="pg-head">
        <KindMenu page={page} />
        <StageMenu page={page} />
        {item.status === 'inbox' && <span className="pg-note">In your inbox</span>}
        {item.status === 'archived' && <span className="pg-note">Archived</span>}
        {beside && more}
      </header>
      <TitleField ref={titleRef} value={note.title} onChange={note.setTitle} onSave={note.saveTitle} onEnter={onEnter} />
      {byline}
      <TagLine value={item.tags} onChange={setTags} />
      {folded && <FoldedFields page={page}>{fields}</FoldedFields>}
      {hasTasks && (
        <div className="pg-tabs" role="group" aria-label="Show">
          <button type="button" className="ui-vtab" aria-pressed={showing === 'page'} onClick={() => onTab('page')}>
            <List strokeWidth={1.8} aria-hidden /> Page
          </button>
          <button type="button" className="ui-vtab" aria-pressed={showing === 'tasks'} onClick={() => onTab('tasks')}>
            <CircleCheck strokeWidth={1.8} aria-hidden /> Tasks
            {tasks.length > 0 && <span className="ui-muted">{tasks.length - done}</span>}
          </button>
        </div>
      )}
      <div className="pg-text" hidden={showing !== 'page'}>
        {children}
      </div>
      {showing === 'tasks' && <PageTasks id={item.id} tasks={tasks.map((t) => ({ ...t, itemId: item.id, item: summary }))} />}
      <Suggestions id={item.id} list={it.data!.suggestions} />
      <PageLinks id={item.id} />
    </>
  );
  const bottom = (
    <p className="pg-foot">
      <span aria-live="polite" data-state={note.state} title={note.state === 'offline' ? 'Your edits are saved in this browser and sent when the server answers.' : undefined}>
        {STATUS[note.state]}
      </span>
      {!folded && foot}
    </p>
  );
  const dialogs = (
    <>
      {note.state === 'gone' && <Gone onKeep={() => void actions.rescue(item.id, { title: note.title || item.title, body: note.text, tags: item.tags })} onDiscard={() => actions.discard(item.id, note.text)} />}
      <ConflictDialog conflict={active ? it.conflict : null} onResolve={note.resolve} />
    </>
  );

  if (beside) {
    return (
      <div ref={root} className="pg" data-beside data-testid="page">
        {dialogs}
        {cover && <Cover src={cover} y={coverY} />}
        {text}
        {bottom}
      </div>
    );
  }
  return (
    <div ref={root} className="pg" data-testid="page" data-fields={aside || undefined}>
      {dialogs}
      <div className="pg-sheet">
        {aside && (
          <aside className="pg-fields" aria-label="Fields" data-testid="fields">
            {fields}
          </aside>
        )}
        <div className={restore ? 'pg-scroll sh-scroll' : 'pg-scroll'} data-scroll-restoration-id={restore ? `page-${item.id}` : undefined}>
          {cover && (
            <Cover
              src={cover}
              y={coverY}
              moving={moving}
              onMoved={(at) => {
                setMoving(false);
                if (at !== null) set({ cover_y: at });
              }}
            />
          )}
          {!moving && (
            <div className="pg-float">
              {!narrow && <Button icon={PanelLeft} aria-label={shown ? 'Hide fields' : 'Show fields'} title={shown ? 'Hide fields' : 'Show fields'} aria-expanded={shown} onClick={() => setShown(!shown)} />}
              {start}
              <span />
              {item.status === 'inbox' && (
                <Button icon={Check} onClick={() => set({ status: 'library' })}>
                  File in library
                </Button>
              )}
              {item.status === 'archived' && <Button onClick={() => set({ status: 'library' })}>Unarchive</Button>}
              {buttons}
              {picker}
              {more}
            </div>
          )}
          <article className="pg-inner" data-flat={!cover || undefined}>
            {text}
          </article>
          {bottom}
        </div>
      </div>
    </div>
  );
}

/** What you can do with the page as a place: open it beside, pin it, copy its link. */
function usePageEntries({ summary }: PageModel, canMove: boolean): MenuEntry[] {
  const router = useRouter();
  const { isPinned, toggle } = usePins();
  const ref = refOf(summary);
  const pinned = isPinned(ref);
  /** The same page can't be open twice: the main sheet goes back to the tab next to it. */
  const moveBeside = async () => {
    setTabs(closeTabs(getTabs(), (k) => k === ref));
    await router.navigate({ href: activeHref(), replace: true });
    openBeside(ref);
  };
  return [
    canMove && { label: 'Open beside', icon: Columns2, run: () => void moveBeside() },
    !!summary.url && { label: 'Open the original', icon: ArrowUpRight, run: () => void window.open(summary.url, '_blank', 'noopener') },
    { label: pinned ? 'Unpin' : 'Pin to sidebar', icon: pinned ? PinOff : Pin, run: () => void toggle(ref) },
    {
      label: 'Copy link',
      icon: Copy,
      run: () =>
        void navigator.clipboard.writeText(new URL(refHref(ref, summary), location.href).href).then(
          () => toast('Copied the link', { tone: 'ok' }),
          () => toast('Couldn’t copy the link', { tone: 'error' }),
        ),
    },
  ];
}

/** On a phone and beside another page: the fields on one line, which opens. */
function FoldedFields({ page, children }: { page: PageModel; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const short = fieldsInShort(page);
  return (
    <div className="pg-folded" data-open={open || undefined}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight strokeWidth={1.8} aria-hidden />
        <b>Fields</b>
        {!open && <span>{short}</span>}
      </button>
      {open && <div data-testid="fields">{children}</div>}
    </div>
  );
}

/** The tasks written in the page's text, done ones last, and a line for another one. */
function PageTasks({ id, tasks }: { id: string; tasks: TaskView[] }) {
  return (
    <div className="pg-tasks" data-testid="page-tasks">
      {[...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)].map((t) => (
        <TaskRow key={`${t.line} ${t.text}`} task={t} />
      ))}
      <TaskAdd itemId={id} />
    </div>
  );
}
