import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Folder, FolderPlus, ListTree, Plus, SquarePen, X } from 'lucide-react';
import { folderName, type NotesTree } from '@cabinet/core/notes';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import type { ItemDetail } from '../lib/api.ts';
import { onLibraryEvent } from '../lib/events.ts';
import { MOD, relTime } from '../lib/meta.ts';
import { useFoldable, useFoldKey, useRemembered } from '../lib/panel.ts';
import { useNoteActions, type NoteActions } from './actions.ts';
import { notesQuery } from './api.ts';
import { readDrafts } from './drafts.ts';
import { FolderView } from './FolderView.tsx';
import { MoveDialog, type Moving } from './MoveDialog.tsx';
import { NoteView } from './NoteView.tsx';
import { closeTabs, folderTab, getTabs, moveFolderTabs, noteKey, setTabs, showTab, tabFolder, tabNote, takeNewTab, useTabs, type TabKey } from './tabs.ts';
import { Tree } from './Tree.tsx';
import './notes.css';

/** Notes kept ready in the background, so switching tabs keeps your place and your undo history. */
const KEPT = 12;

/** Text typed in a note that is gone stays open until you say what to do with it. */
const hasDraft = (key: TabKey) => !!tabNote(key) && readDrafts(tabNote(key)!).length > 0;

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
  const { tabs, active } = useTabs();
  const phone = useMedia('(max-width: 760px)');
  const list = useFoldable(LIST);
  const listEl = useRef<HTMLElement>(null);
  const foldList = () => {
    const pressed = document.activeElement?.matches('.nt-fold');
    flushSync(() => list.setOpen(!list.open));
    // From the keyboard: the button that folded it is gone, so go on to the one that brings it back.
    if (pressed) document.querySelector<HTMLElement>(list.open ? '.nt-tabs .nt-fold' : '.nt-tree .nt-fold')?.focus();
  };
  useFoldKey(true, foldList);
  const [side, setSide] = useRemembered('cabinet.notes.side', () => matchMedia('(min-width: 1360px)').matches);
  const [moving, setMoving] = useState<Moving | null>(null);
  const tree = useQuery(notesQuery).data;

  // ---------------------------------------------------------------- the address decides what is on screen

  const current: TabKey | null = id ? noteKey(id) : folder ? folderTab(folder) : null;
  useEffect(() => {
    if (current) setTabs(showTab(getTabs(), current, takeNewTab()));
    else if (!phone && !fresh && getTabs().active) actions.goToActive();
  }, [actions, current, fresh, phone]);

  const [visited, setVisited] = useState<string[]>([]);
  if (id && visited[0] !== id) setVisited([id, ...visited.filter((v) => v !== id)].slice(0, KEPT));
  const kept = visited.filter((v) => v === id || tabs.includes(noteKey(v))).sort();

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

  // ---------------------------------------------------------------- tabs follow the library

  const swept = useRef(false);
  useEffect(() => {
    if (!tree || swept.current) return;
    swept.current = true;
    // Whatever was deleted or archived since the last visit, except what was asked for just now.
    const notes = new Set(tree.notes.map((n) => noteKey(n.id)));
    const folders = new Set(tree.folders.map(folderTab));
    setTabs(closeTabs(getTabs(), (k) => k !== current && !notes.has(k) && !folders.has(k) && !hasDraft(k)));
  }, [tree, current]);

  useEffect(
    () =>
      onLibraryEvent((e) => {
        const before = getTabs();
        if (e.kind === 'deleted' && e.id) setTabs(closeTabs(before, (k) => k === noteKey(e.id) && !hasDraft(k)));
        else if (e.kind === 'folders' && e.oldPath) setTabs(moveFolderTabs(before, e.oldPath, e.path));
        if (getTabs().active !== before.active) actions.goToActive();
      }),
    [actions],
  );

  // ---------------------------------------------------------------- tabs

  const close = useCallback(
    (key: TabKey) => {
      const before = getTabs();
      setTabs(closeTabs(before, (k) => k === key));
      if (getTabs().active !== before.active) actions.goToActive();
    },
    [actions],
  );
  const show = useCallback(
    (key: TabKey) => {
      const n = tabNote(key);
      if (n) actions.openNote(n);
      else actions.openFolder(tabFolder(key)!);
    },
    [actions],
  );
  const newHere = useCallback(() => void actions.newNote({ folder: here }), [actions, here]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !e.ctrlKey) return;
      const s = getTabs();
      if (s.tabs.length < 2 || !s.active) return;
      e.preventDefault();
      const at = s.tabs.indexOf(s.active) + (e.shiftKey ? -1 : 1);
      show(s.tabs[(at + s.tabs.length) % s.tabs.length]);
    };
    // From the Mac app's menu. Saying "handled" stops the fallback (closing the window, opening this page).
    const onNew = (e: Event) => {
      e.preventDefault();
      newHere();
    };
    const onClose = (e: Event) => {
      const a = getTabs().active;
      if (!a || !current) return;
      e.preventDefault();
      close(a);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('cabinet:new-note', onNew);
    window.addEventListener('cabinet:close-tab', onClose);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('cabinet:new-note', onNew);
      window.removeEventListener('cabinet:close-tab', onClose);
    };
  }, [close, current, newHere, show]);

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
        <div className="nt-tabs">
          {!list.open && (
            <button type="button" className="nt-iconbtn nt-fold" onMouseDown={(e) => e.preventDefault()} onClick={foldList} aria-label="Show notes list" title={`Show the notes list (⇧ ${MOD} \\)`}>
              <ListTree size={16} strokeWidth={1.8} aria-hidden />
            </button>
          )}
          <div className="nt-tabstrip" role="tablist" aria-label="Open notes">
            {tabs.map((key) => (
              <Tab key={key} tabKey={key} active={key === active} tree={tree} onShow={() => show(key)} onClose={() => close(key)} />
            ))}
          </div>
          <button type="button" className="nt-iconbtn" onClick={newHere} aria-label="New note in a new tab" title={here ? `New note in ${folderName(here)}` : 'New note'}>
            <Plus size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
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

function Tab({ tabKey, active, tree, onShow, onClose }: { tabKey: TabKey; active: boolean; tree: NotesTree | undefined; onShow: () => void; onClose: () => void }) {
  const note = tabNote(tabKey);
  const Icon = note ? FileText : Folder;
  const qc = useQueryClient();
  const label = note ? (tree?.notes.find((n) => n.id === note)?.title ?? qc.getQueryData<ItemDetail>(['item-edit', note])?.item.title ?? (tree ? 'Note' : '')) : folderName(tabFolder(tabKey)!);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) el.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <div ref={el} className="nt-tab" data-active={active || undefined} onAuxClick={(e) => e.button === 1 && onClose()} onMouseDown={(e) => e.button === 1 && e.preventDefault()}>
      <button type="button" role="tab" aria-selected={active} onClick={onShow} title={label}>
        <Icon size={13} strokeWidth={1.8} aria-hidden />
        <span className="nt-name">{label}</span>
      </button>
      <button type="button" className="nt-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
        <X size={13} aria-hidden />
      </button>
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
