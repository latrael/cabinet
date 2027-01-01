import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { FolderPlus, ListTree, SquarePen } from 'lucide-react';
import type { Ref } from '@cabinet/core/layout';
import type { NotesTree } from '@cabinet/core/notes';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import { MOD, relTime } from '../lib/meta.ts';
import { useFoldable, useFoldKey, useRemembered } from '../lib/panel.ts';
import { setUi } from '../lib/store.ts';
import { besideItem, useBeside } from '../shell/beside.ts';
import { folderTab, noteKey, useTabs } from '../shell/tabs.ts';
import { useNoteActions, type NoteActions } from './actions.ts';
import { notesQuery } from './api.ts';
import { FolderView } from './FolderView.tsx';
import { MoveDialog, type Moving } from './MoveDialog.tsx';
import { NoteView } from './NoteView.tsx';
import { Tree } from './Tree.tsx';
import './notes.css';

/** Notes kept ready in the background, so switching tabs keeps your place and your undo history. */
const KEPT = 12;

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = matchMedia(query);
      m.addEventListener('change', fn);
      return () => m.removeEventListener('change', fn);
    },
    () => matchMedia(query).matches,
  );
}

const LIST = { key: 'cabinet.notes.treeWidth', openKey: 'cabinet.notes.tree', initial: 252, min: 200, max: 460, folded: 0 };

export function NotesPage() {
  const navigate = useNavigate();
  const actions = useNoteActions();
  const { id, folder, fresh, hash, visit } = useRouterState({
    select: (s) => {
      // All from the matched route: `location` changes a moment earlier, and mixing the two would
      // look like nothing is open while a page is on its way in.
      const search = (s.matches.find((m) => m.routeId === '/notes')?.search ?? {}) as { folder?: string; new?: 1 };
      return { id: (s.matches.at(-1)?.params as { id?: string } | undefined)?.id, folder: search.folder, fresh: !!search.new, hash: s.location.hash, visit: (s.location.state as { key?: string }).key };
    },
    structuralSharing: true,
  });
  const { tabs } = useTabs();
  /** Open beside: the note can only be edited in one place. */
  const beside = besideItem(useBeside());
  const phone = useMedia('(max-width: 760px)');
  const list = useFoldable(LIST);
  const listEl = useRef<HTMLElement>(null);
  const foldList = () => {
    const pressed = document.activeElement?.matches('.nt-fold');
    flushSync(() => list.setOpen(!list.open));
    // From the keyboard: the button that folded it is gone, so go on to the one that brings it back.
    if (pressed) document.querySelector<HTMLElement>(list.open ? '.nt-main .nt-fold' : '.nt-tree .nt-fold')?.focus();
  };
  useFoldKey(true, foldList);
  const [side, setSide] = useRemembered('cabinet.notes.side', () => matchMedia('(min-width: 1360px)').matches);
  const [moving, setMoving] = useState<Moving | null>(null);
  const tree = useQuery(notesQuery).data;

  // ---------------------------------------------------------------- the address decides what is on screen

  const current: Ref | null = id ? noteKey(id) : folder ? folderTab(folder) : null;

  const [visited, setVisited] = useState<string[]>([]);
  if (id && visited[0] !== id) setVisited([id, ...visited.filter((v) => v !== id)].slice(0, KEPT));
  const kept = visited.filter((v) => v === id || (tabs.includes(noteKey(v)) && v !== beside)).sort();

  const heading = useMemo(() => {
    if (!hash) return null;
    try {
      return { text: decodeURIComponent(hash) };
    } catch {
      return { text: hash };
    }
    // `visit`: following the same link again scrolls there again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, id, visit]);

  const here = folder ?? tree?.notes.find((n) => n.id === id)?.folder ?? '';

  // New notes go in the folder on screen, from wherever they are made.
  useEffect(() => {
    setUi({ folder: here });
    return () => setUi({ folder: '' });
  }, [here]);

  const started = useRef(false);
  useEffect(() => {
    if (!fresh || started.current) return;
    started.current = true;
    void navigate({ to: '/notes', search: {}, replace: true });
    void actions.newNote();
  }, [actions, fresh, navigate]);

  return (
    <div className="nt" data-view={current ? 'page' : 'tree'} data-tree={list.open || undefined} style={{ '--nt-tree': `${list.width}px` } as React.CSSProperties}>
      <section ref={listEl} className="nt-tree" aria-label="Folders and notes">
        <Tree tree={tree} active={current} folder={here} actions={actions} onMove={setMoving} onFold={foldList} />
      </section>
      <section className="nt-main">
        <ResizeEdge
          panel={listEl}
          side="left"
          label="Resize notes list"
          width={list.width}
          min={LIST.folded}
          max={LIST.max}
          onResize={list.resize}
          onReset={list.reset}
          onFold={foldList}
          hidden={!list.open}
          testId="notes-list-resize"
        />
        {!list.open && (
          <button type="button" className="nt-iconbtn nt-fold" onMouseDown={(e) => e.preventDefault()} onClick={foldList} aria-label="Show notes list" title={`Show the notes list (⇧ ${MOD} \\)`}>
            <ListTree size={16} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        <div className="nt-panes">
          {kept.map((v) => (
            <div key={v} className="nt-pane" hidden={v !== id} data-note={v}>
              <NoteView id={v} active={v === id} heading={v === id ? heading : null} side={side} onSide={setSide} phone={phone} actions={actions} onMove={setMoving} />
            </div>
          ))}
          {folder && (
            <div className="nt-pane">
              <FolderView key={folder} path={folder} tree={tree} phone={phone} actions={actions} onMove={setMoving} />
            </div>
          )}
          {!current && !phone && <Home tree={tree} actions={actions} />}
        </div>
      </section>
      {moving && <MoveDialog moving={moving} actions={actions} onClose={() => setMoving(null)} />}
    </div>
  );
}

/** Nothing open: start something, or pick up where you left off. */
function Home({ tree, actions }: { tree: NotesTree | undefined; actions: NoteActions }) {
  const [naming, setNaming] = useState(false);
  const recent = [...(tree?.notes ?? [])].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 8);
  return (
    <div className="nt-scroll">
      <article className="nt-page nt-home" data-testid="notes-home">
        <h2 className="page-title">Notes</h2>
        <p className="page-lede">Folders of Markdown notes, linked to everything else you’ve saved.</p>
        <div className="nt-folder-tools">
          <button className="btn btn-primary" onClick={() => void actions.newNote()}>
            <SquarePen size={14} aria-hidden /> New note
          </button>
          {naming ? (
            <input
              className="field !w-56"
              autoFocus
              placeholder="Folder name"
              aria-label="Folder name"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setNaming(false);
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const name = e.target.value.replaceAll('/', ' ').trim();
                setNaming(false);
                if (name) void actions.newFolder(name).then((path) => path && actions.openFolder(path));
              }}
            />
          ) : (
            <button className="btn" onClick={() => setNaming(true)}>
              <FolderPlus size={14} aria-hidden /> New folder
            </button>
          )}
        </div>
        {recent.length > 0 && (
          <>
            <h3 className="nt-home-head">Recent</h3>
            <ul className="nt-folder-notes">
              {recent.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => actions.openNote(n.id)}>
                    <span className="nt-folder-note-title">{n.title}</span>
                    <span className="nt-folder-note-date">{[n.folder, relTime(n.updated)].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
    </div>
  );
}
