import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { openSearchPanel } from '@codemirror/search';
import { EditorView } from '@codemirror/view';
import { BookOpen, FolderInput, LayoutTemplate, Loader2, PenLine } from 'lucide-react';
import { folderOfPath, TEMPLATES_FOLDER } from '@cabinet/core/notes';
import { Markdown } from '../components/ItemContent.tsx';
import { Editor } from '../editor/Editor.tsx';
import { ApiError } from '../lib/api.ts';
import { findHeading, headings } from '../lib/markdown.ts';
import { MOD } from '../lib/meta.ts';
import { getUi } from '../lib/store.ts';
import { useItem } from '../lib/useItem.ts';
import { Gone } from '../page/Gone.tsx';
import { usePageKey, type It } from '../page/model.ts';
import { Page, type PageTab } from '../page/Page.tsx';
import { closeTabs, getTabs, noteKey, replaceTab, setTabs, takeNew } from '../shell/tabs.ts';
import { Button } from '../ui/ui.tsx';
import type { NoteActions } from './actions.ts';
import { readDrafts } from './drafts.ts';
import { MoveDialog } from './MoveDialog.tsx';
import { useNoteText } from './useNoteText.ts';

interface NoteViewProps {
  id: string;
  /** On screen. Notes in other tabs stay as they are, out of sight. */
  active: boolean;
  /** Scroll to this heading. A new object each time a link asks for it. */
  heading: { text: string } | null;
  /** At the left over the page: what brings the folders back. */
  start?: ReactNode;
  actions: NoteActions;
}

/** A note in the main sheet, by its id. */
export function NoteView({ id, active, heading, start, actions }: NoteViewProps) {
  const navigate = useNavigate();
  const it = useItem(id, { quiet: !active });
  const item = it.data?.item;
  const other = item && item.type !== 'note';
  const proper = item && item.id !== id ? item.id : null;

  useEffect(() => {
    if (!active || (!other && !proper)) return;
    if (other) {
      setTabs(closeTabs(getTabs(), (k) => k === noteKey(id)));
      void navigate({ to: '/item/$id', params: { id: item.id }, replace: true });
    } else if (proper) {
      setTabs(replaceTab(getTabs(), noteKey(id), noteKey(proper)));
      void navigate({ to: '/notes/$id', params: { id: proper }, replace: true });
    }
  }, [active, id, item, navigate, other, proper]);

  if (other || proper) return null;
  if (!it.data) return <NotOpen id={id} it={it} actions={actions} />;
  return <NoteEditor it={it} active={active} heading={heading} start={start} actions={actions} />;
}

/** An item that is on its way, can't be reached or is gone, maybe with text here that was never saved. */
export function NotOpen({ id, it, actions }: { id: string; it: It; actions: NoteActions }) {
  if (!it.query.isError) return <Loader2 className="pg-loading animate-spin" size={18} aria-label="Opening" />;
  const gone = it.query.error instanceof ApiError && it.query.error.status === 404;
  const [draft] = gone ? readDrafts(id) : [];
  if (draft) return <Gone text={draft.text} onKeep={() => void actions.rescue(id, { title: draft.title, body: draft.text })} onDiscard={() => actions.discard(id, draft.text)} />;
  return (
    <div className="pg-blank">
      <p>{gone ? 'This isn’t in your cabinet any more. It may have been deleted.' : 'Can’t reach your home server right now.'}</p>
      {gone ? <Button onClick={() => actions.discard(id)}>Close</Button> : <Button onClick={() => void it.query.refetch()}>Try again</Button>}
    </div>
  );
}

interface NoteEditorProps {
  it: It;
  active?: boolean;
  heading?: NoteViewProps['heading'];
  start?: ReactNode;
  /** In the panel beside the main sheet. */
  beside?: boolean;
  /** Scrolls back to its place on the way back: for a page that isn't kept open. */
  restore?: boolean;
  actions: NoteActions;
}

/** An open note: its page with the live editor, in the main sheet or beside it. */
export function NoteEditor({ it, active = true, heading = null, start, beside = false, restore, actions }: NoteEditorProps) {
  const detail = it.data!;
  const { item } = detail;
  const folder = folderOfPath(item.path);
  const note = useNoteText(it);
  const [tab, setTab] = useState<PageTab>('page');
  const [reading, setReading] = useState(false);
  const [moving, setMoving] = useState(false);
  const editor = useRef<EditorView | null>(null);
  const read = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const [isNew] = useState(() => takeNew(item.id));

  // A new note starts with its title; one made from a link already has it.
  useEffect(() => {
    if (!isNew) return;
    if (!note.title) title.current?.focus();
    else editor.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  const goTo = useCallback(
    (text: string) => {
      setTab('page');
      // The lines above are measured first, so the heading ends up where it should.
      return setTimeout(() => {
        const doc = editor.current?.state.doc.toString() ?? '';
        const found = findHeading(doc, text);
        if (!found) return;
        if (reading) {
          const nth = headings(doc).findIndex((h) => h.pos === found.pos);
          read.current?.querySelectorAll('.prose-cabinet > :is(h1, h2, h3, h4, h5, h6)')[nth]?.scrollIntoView({ block: 'start' });
        } else editor.current?.dispatch({ effects: EditorView.scrollIntoView(found.pos, { y: 'start', yMargin: 24 }) });
      }, 60);
    },
    [reading],
  );
  useEffect(() => {
    if (!active || !heading) return;
    const t = goTo(heading.text);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, heading]);

  const toggleReading = () => {
    setTab('page');
    setReading(!reading);
  };
  usePageKey(active, beside, (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'e' || (e.ctrlKey && MOD === '⌘')) return;
    const { capture, palette } = getUi();
    if (capture || palette || document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    toggleReading();
  });
  useEffect(() => {
    if (!active) return;
    editor.current?.requestMeasure();
    const onFind = (e: Event) => {
      const view = editor.current;
      if (!view?.dom.contains(document.activeElement)) return;
      e.preventDefault();
      openSearchPanel(view);
    };
    window.addEventListener('cabinet:find', onFind);
    return () => window.removeEventListener('cabinet:find', onFind);
  }, [active]);

  const outline = useMemo(() => headings(note.text), [note.text]);
  const words = useMemo(() => note.text.replace(/!\[\[[^\]\n]*\]\]|!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0, [note.text]);
  const open = useCallback((target: string, opts: { newTab?: boolean; heading?: string }) => void actions.follow(target, { ...opts, folder }), [actions, folder]);
  const top = Math.min(...outline.map((h) => h.level));

  return (
    <>
      <Page
        it={it}
        note={note}
        tab={tab}
        onTab={setTab}
        beside={beside}
        active={active}
        restore={restore}
        start={start}
        titleRef={title}
        onEnter={() => editor.current?.focus()}
        buttons={
          reading && (
            <Button icon={PenLine} onClick={() => setReading(false)}>
              Edit
            </Button>
          )
        }
        menu={[{ label: reading ? 'Edit' : 'Read', icon: reading ? PenLine : BookOpen, hint: `${MOD} E`, run: toggleReading }]}
        filing={[
          { label: 'Move to…', icon: FolderInput, run: () => setMoving(true) },
          folder.split('/')[0] !== TEMPLATES_FOLDER && { label: 'Save as template', icon: LayoutTemplate, run: () => void actions.saveAsTemplate(item.title, note.text) },
        ]}
        outline={
          outline.length > 0 && (
            <nav className="pg-outline" aria-label="On this page" data-testid="outline">
              <h3>On this page</h3>
              {outline.map((h) => (
                <button key={h.pos} type="button" style={{ '--depth': h.level - top } as CSSProperties} onClick={() => void goTo(h.text)}>
                  {h.text.replace(/[*_`~=]+|\$/g, '').replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')}
                </button>
              ))}
            </nav>
          )
        }
        foot={
          words > 0 && (
            <span>
              {words} {words === 1 ? 'word' : 'words'}
            </span>
          )
        }
      >
        <div data-testid="notes-editor" data-dropzone hidden={reading}>
          <Editor
            value={note.text}
            onChange={note.change}
            onSave={() => void note.save()}
            placeholder="Start writing. Type / for headings, pictures, equations and more, or [[ to link."
            excludeId={item.id}
            minHeight={beside ? '120px' : '30vh'}
            ariaLabel="Note"
            live
            title={item.title}
            onOpenLink={open}
            onView={(v) => (editor.current = v)}
          />
        </div>
        {reading && (
          <div ref={read} data-testid="note-reading">
            {note.text.trim() ? <Markdown md={note.text} detail={detail} note onOpenLink={open} /> : <p className="pg-hint">Nothing written here yet.</p>}
          </div>
        )}
      </Page>
      {moving && <MoveDialog moving={{ kind: 'note', id: item.id, title: item.title, folder }} actions={actions} onClose={() => setMoving(false)} />}
    </>
  );
}
