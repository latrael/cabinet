import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, FolderTree } from 'lucide-react';
import type { Ref } from '@cabinet/core/layout';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import { MOD } from '../lib/meta.ts';
import { useFoldable, useFoldKey } from '../lib/panel.ts';
import { setUi } from '../lib/store.ts';
import { besideItem, useBeside } from '../shell/beside.ts';
import { folderTab, getTabs, noteKey, useTabs } from '../shell/tabs.ts';
import { Button } from '../ui/ui.tsx';
import { useNoteActions } from './actions.ts';
import { notesQuery } from './api.ts';
import { FoldersHome, FolderView } from './FolderView.tsx';
import { MoveDialog, type Moving } from './MoveDialog.tsx';
import { NoteView } from './NoteView.tsx';
import { Tree } from './Tree.tsx';
import { keepWithFolders, useWithFolders, withFolders } from './with-folders.ts';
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

const LIST = { key: 'cabinet.notes.treeWidth', openKey: 'cabinet.notes.tree', initial: 236, min: 190, max: 460, folded: 0 };

/** The open note, or a folder's page, and the tree of folders while you are in them. */
export function NotesPage() {
  const navigate = useNavigate();
  const { id, folder, fresh, hash, visit, fromFolders } = useRouterState({
    select: (s) => {
      // All from the matched route: `location` changes a moment earlier, and mixing the two would
      // look like nothing is open while a page is on its way in.
      const search = (s.matches.find((m) => m.routeId === '/notes')?.search ?? {}) as { folder?: string; new?: 1 };
      const state = s.location.state as { key?: string; cabinetFolders?: boolean };
      return { id: (s.matches.at(-1)?.params as { id?: string } | undefined)?.id, folder: search.folder, fresh: !!search.new, hash: s.location.hash, visit: state.key, fromFolders: !!state.cabinetFolders };
    },
    structuralSharing: true,
  });
  const { tabs } = useTabs();
  /** Open beside: the note can only be edited in one place. */
  const beside = besideItem(useBeside());
  const phone = useMedia('(max-width: 760px)');
  const list = useFoldable(LIST);
  const listEl = useRef<HTMLElement>(null);

  // ---------------------------------------------------------------- the folders, next to what was opened from them

  const among = useWithFolders(id);
  const shown = list.open && (!id || among);
  const showFolders = (on: boolean) => {
    if (!id) return list.setOpen(on);
    withFolders(id, on);
    if (on) list.setOpen(true);
    // This visit remembers it too, for when you come back to it.
    if (fromFolders !== on) void navigate({ to: '/notes/$id', params: { id }, hash: true, replace: true, state: { cabinetFolders: on || undefined } as never });
  };
  const foldList = () => {
    const pressed = document.activeElement?.matches('.nt-fold');
    flushSync(() => showFolders(!shown));
    // From the keyboard: the button that folded it is gone, so go on to the one that brings it back.
    if (pressed) document.querySelector<HTMLElement>(shown ? '.nt-pane:not([hidden]) .nt-fold' : '.nt-tree .nt-fold')?.focus();
  };
  useFoldKey(true, foldList);
  useEffect(() => keepWithFolders((v) => getTabs().tabs.includes(noteKey(v))), [tabs]);
  useEffect(() => {
    if (id && fromFolders) withFolders(id, true);
  }, [fromFolders, id, visit]);

  /** What is opened from the tree or a folder's page keeps the folders; a link in a note doesn't. */
  const actions = useNoteActions({ folders: phone || shown });
  const linked = useNoteActions();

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
    void linked.newNote();
  }, [fresh, linked, navigate]);

  let start = null;
  if (phone) {
    if (current && (among || !id)) start = <Button icon={ChevronLeft} onClick={() => actions.openFolder('')} aria-label="Folders" title="Folders" />;
  } else if (!shown) start = <Button icon={FolderTree} className="nt-fold" onMouseDown={(e) => e.preventDefault()} onClick={foldList} aria-label="Show folders" title={`Show folders (⇧ ${MOD} \\)`} />;

  return (
    <div className="nt" data-view={current ? 'page' : 'tree'} data-tree={shown || undefined} style={{ '--nt-tree': `${list.width}px` } as React.CSSProperties}>
      <section ref={listEl} className="nt-tree" aria-label="Folders and notes">
        {(phone ? !current : shown) && <Tree tree={tree} active={current} folder={here} actions={actions} onMove={setMoving} onFold={foldList} />}
      </section>
      <section className="nt-main">
        <ResizeEdge
          panel={listEl}
          side="left"
          label="Resize folders"
          width={list.width}
          min={LIST.folded}
          max={LIST.max}
          onResize={list.resize}
          onReset={list.reset}
          onFold={foldList}
          hidden={!shown}
          testId="notes-list-resize"
        />
        {kept.map((v) => (
          <div key={v} className="nt-pane" hidden={v !== id} data-note={v}>
            <NoteView id={v} active={v === id} heading={v === id ? heading : null} start={v === id && start} actions={linked} />
          </div>
        ))}
        {!id && (
          <div className="nt-pane">
            {folder ? <FolderView key={folder} path={folder} tree={tree} start={start} actions={actions} onMove={setMoving} /> : !phone && <FoldersHome tree={tree} start={start} actions={actions} />}
          </div>
        )}
      </section>
      {moving && <MoveDialog moving={moving} actions={actions} onClose={() => setMoving(null)} />}
    </div>
  );
}
