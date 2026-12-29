import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { DropdownMenu } from 'radix-ui';
import { EditorView } from '@codemirror/view';
import { Archive, ArchiveRestore, BookOpen, Check, ChevronLeft, FolderInput, LayoutTemplate, Loader2, PanelRight, PenLine } from 'lucide-react';
import { folderName, folderOfPath, TEMPLATES_FOLDER } from '@cabinet/core/notes';
import { ConflictDialog } from '../components/ConflictDialog.tsx';
import { ConnectionsPanel } from '../components/ConnectionsPanel.tsx';
import { Markdown } from '../components/ItemContent.tsx';
import { TagInput } from '../components/TagInput.tsx';
import { Editor } from '../editor/Editor.tsx';
import { ApiError } from '../lib/api.ts';
import { findHeading, headings } from '../lib/markdown.ts';
import { MOD } from '../lib/meta.ts';
import { getUi } from '../lib/store.ts';
import { useItem } from '../lib/useItem.ts';
import { ItemMenu } from '../routes/ItemPage.tsx';
import type { NoteActions } from './actions.ts';
import type { Moving } from './MoveDialog.tsx';
import { closeTabs, getTabs, noteKey, replaceTab, setTabs, takeNew } from './tabs.ts';
import { ancestors } from './rows.ts';
import { useNoteText, type SaveState } from './useNoteText.ts';

export interface NoteViewProps {
  id: string;
  /** On screen. Notes in other tabs stay as they are, out of sight. */
  active: boolean;
  /** Scroll to this heading. A new object each time a link asks for it. */
  heading: { text: string } | null;
  side: boolean;
  onSide: (open: boolean) => void;
  phone: boolean;
  actions: NoteActions;
  onMove: (moving: Moving) => void;
}

export function NoteView(props: NoteViewProps) {
  const { id, active, actions } = props;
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
  if (!it.data) {
    if (!it.query.isError) return <Loader2 className="nt-loading animate-spin" size={18} aria-label="Opening" />;
    const gone = it.query.error instanceof ApiError && it.query.error.status === 404;
    return (
      <div className="nt-blank">
        <p>{gone ? 'This note isn’t in your cabinet any more. It may have been deleted.' : 'Can’t reach your home server right now.'}</p>
        {gone ? (
          <button
            className="btn"
            onClick={() => {
              setTabs(closeTabs(getTabs(), (k) => k === noteKey(id)));
              actions.goToActive();
            }}
          >
            Close
          </button>
        ) : (
          <button className="btn" onClick={() => void it.query.refetch()}>
            Try again
          </button>
        )}
      </div>
    );
  }
  return <NoteEditor {...props} it={it} />;
}

const STATUS: Record<SaveState, string> = {
  idle: '',
  unsaved: 'Not saved yet',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline, kept on this device',
};

function NoteEditor({ it, active, heading, side, onSide, phone, actions, onMove }: NoteViewProps & { it: ReturnType<typeof useItem> }) {
  const detail = it.data!;
  const { item } = detail;
  const folder = folderOfPath(item.path);
  const note = useNoteText(it);
  const [reading, setReading] = useState(false);
  const editor = useRef<EditorView | null>(null);
  const read = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const [isNew] = useState(() => takeNew(item.id));

  // A new note starts with its title; one made from a link already has it.
  useEffect(() => {
    if (!isNew) return;
    if (item.title === 'Untitled') title.current?.focus();
    else editor.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  const goTo = useCallback(
    (text: string) => {
      const doc = editor.current?.state.doc.toString() ?? '';
      const found = findHeading(doc, text);
      if (!found) return;
      if (reading) {
        const nth = headings(doc).findIndex((h) => h.pos === found.pos);
        read.current?.querySelectorAll('.prose-cabinet > :is(h1, h2, h3, h4, h5, h6)')[nth]?.scrollIntoView({ block: 'start' });
      } else editor.current?.dispatch({ effects: EditorView.scrollIntoView(found.pos, { y: 'start', yMargin: 24 }) });
    },
    [reading],
  );
  useEffect(() => {
    if (!active || !heading) return;
    // The lines above are measured first, so the heading ends up where it should.
    const t = setTimeout(() => goTo(heading.text), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, heading]);

  useEffect(() => {
    if (!active) return;
    editor.current?.requestMeasure();
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'e' || (e.ctrlKey && MOD === '⌘')) return;
      const { capture, palette } = getUi();
      if (capture || palette || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setReading((r) => !r);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  const outline = useMemo(() => headings(note.text), [note.text]);
  const words = useMemo(() => note.text.replace(/!\[\[[^\]\n]*\]\]|!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0, [note.text]);
  const open = useCallback((target: string, opts: { newTab?: boolean; heading?: string }) => void actions.follow(target, { ...opts, folder }), [actions, folder]);
  const setStatus = (status: string) => void it.mutate(() => ({ frontmatter: { status } }));

  return (
    <div className="nt-note">
      <div className="nt-bar">
        {phone && (
          <button type="button" className="nt-iconbtn" onClick={() => actions.openFolder('')} aria-label="All notes">
            <ChevronLeft size={18} aria-hidden />
          </button>
        )}
        <Crumbs folder={folder} actions={actions} />
        <span className="nt-status" aria-live="polite" data-state={note.state} title={note.state === 'offline' ? 'Your edits are saved in this browser and sent when the server answers.' : undefined}>
          {STATUS[note.state]}
        </span>
        {item.status === 'inbox' && (
          <button className="btn btn-sm" onClick={() => setStatus('library')}>
            <Check size={13} /> File in library
          </button>
        )}
        {item.status === 'archived' && (
          <button className="btn btn-sm" onClick={() => setStatus('library')}>
            Unarchive
          </button>
        )}
        <button type="button" className="nt-iconbtn" aria-pressed={reading} onClick={() => setReading(!reading)} aria-label={reading ? 'Edit' : 'Read'} title={`${reading ? 'Edit' : 'Read'} (${MOD} E)`}>
          {reading ? <PenLine size={16} strokeWidth={1.8} aria-hidden /> : <BookOpen size={16} strokeWidth={1.8} aria-hidden />}
        </button>
        <button type="button" className="nt-iconbtn" aria-pressed={side} onClick={() => onSide(!side)} aria-label="Outline and links" title="Outline and links">
          <PanelRight size={16} strokeWidth={1.8} aria-hidden />
        </button>
        <ItemMenu item={item} onDelete={() => void actions.removeNote(item.id, item.title)}>
          <DropdownMenu.Item className="nt-menu-item" onSelect={() => onMove({ kind: 'note', id: item.id, title: item.title, folder })}>
            <FolderInput size={14} /> Move to…
          </DropdownMenu.Item>
          {folder.split('/')[0] !== TEMPLATES_FOLDER && (
            <DropdownMenu.Item className="nt-menu-item" onSelect={() => void actions.saveAsTemplate(item.title, note.text)}>
              <LayoutTemplate size={14} /> Save as template
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item className="nt-menu-item" onSelect={() => setStatus(item.status === 'archived' ? 'library' : 'archived')}>
            {item.status === 'archived' ? <ArchiveRestore size={14} /> : <Archive size={14} />} {item.status === 'archived' ? 'Unarchive' : 'Archive'}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="nt-menu-line" />
        </ItemMenu>
      </div>

      <div className="nt-body">
        <div className="nt-scroll">
          <article className="nt-page">
            <TitleField ref={title} title={item.title} onSave={(t) => void it.mutate(() => ({ frontmatter: { title: t }, renameFile: true }))} onEnter={() => editor.current?.focus()} />
            <div className="nt-tags">
              <TagInput value={item.tags} onChange={(tags) => void it.mutate(() => ({ frontmatter: { tags } }))} />
            </div>
            <div data-testid="notes-editor" data-dropzone hidden={reading}>
              <Editor
                value={note.text}
                onChange={note.change}
                onSave={() => void note.save()}
                placeholder="Start writing. Type / for headings, pictures, equations and more, or [[ to link."
                excludeId={item.id}
                minHeight="45vh"
                ariaLabel="Note"
                live
                title={item.title}
                onOpenLink={open}
                onView={(v) => (editor.current = v)}
              />
            </div>
            {reading && (
              <div ref={read} data-testid="note-reading">
                {note.text.trim() ? <Markdown md={note.text} detail={detail} note onOpenLink={open} /> : <p className="nt-hint">Nothing written here yet.</p>}
              </div>
            )}
          </article>
          <p className="nt-count">
            {words} {words === 1 ? 'word' : 'words'}
          </p>
        </div>
        {active && side && (
          <aside className="nt-side" aria-label="Outline and links">
            {outline.length > 0 && (
              <nav className="nt-outline" aria-label="Outline" data-testid="outline">
                <h3>Outline</h3>
                {outline.map((h) => (
                  <button key={h.pos} type="button" style={{ '--depth': h.level - Math.min(...outline.map((x) => x.level)) } as React.CSSProperties} onClick={() => goTo(h.text)}>
                    {h.text.replace(/[*_`~=]+|\$/g, '').replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')}
                  </button>
                ))}
              </nav>
            )}
            <ConnectionsPanel detail={detail} />
          </aside>
        )}
      </div>
      <ConflictDialog conflict={active ? it.conflict : null} onResolve={(c) => void note.resolve(c)} />
    </div>
  );
}

/** The folders a note or a folder is in; each opens. */
export function Crumbs({ folder, actions }: { folder: string; actions: NoteActions }) {
  return (
    <nav className="nt-crumbs" aria-label="Folder">
      {folder ? (
        ancestors(folder).map((f) => (
          <button key={f} type="button" onClick={(e) => actions.openFolder(f, { newTab: e.metaKey || e.ctrlKey })}>
            {folderName(f)}
          </button>
        ))
      ) : (
        <span>Notes</span>
      )}
    </nav>
  );
}

/** The title wraps when it is long. Enter goes on to the text. */
function TitleField({ ref, title, onSave, onEnter }: { ref: React.RefObject<HTMLTextAreaElement | null>; title: string; onSave: (title: string) => void; onEnter: () => void }) {
  const shown = title === 'Untitled' ? '' : title;
  const [v, setV] = useState(shown);
  useEffect(() => setV(shown), [shown]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el.parentElement!);
    return () => seen.disconnect();
  }, [ref, v]);
  const save = () => {
    const next = v.replace(/\s+/g, ' ').trim();
    if (next && next !== title) onSave(next);
    else if (!next) setV(shown);
  };
  return (
    <textarea
      ref={ref}
      className="nt-title"
      rows={1}
      value={v}
      placeholder="Untitled"
      aria-label="Title"
      data-testid="item-title"
      onChange={(e) => setV(e.target.value.replace(/\n/g, ' '))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
          onEnter();
        } else if (e.key === 'Escape') setV(shown);
      }}
    />
  );
}
