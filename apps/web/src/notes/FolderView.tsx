import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Ellipsis, FolderInput, FolderPlus, LayoutTemplate, Loader2, SquarePen, Trash2 } from 'lucide-react';
import { kindOf } from '@cabinet/core/kinds';
import { compareNames, folderName, parentFolder, TEMPLATES_FOLDER, type NoteEntry, type NotesTree } from '@cabinet/core/notes';
import { ApiError, type ItemSummary } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { RefLink, refOf } from '../lib/go.tsx';
import { relTime } from '../lib/meta.ts';
import { closeTabs, folderTab, getTabs, replaceTab, setTabs } from '../shell/tabs.ts';
import { MenuButton } from '../ui/menus.tsx';
import { Button, Tile } from '../ui/ui.tsx';
import type { NoteActions } from './actions.ts';
import { folderQuery } from './api.ts';
import type { Moving } from './MoveDialog.tsx';
import { ancestors, notesIn } from './rows.ts';

interface FolderViewProps {
  path: string;
  tree: NotesTree | undefined;
  /** At the left over the page: what brings the folders back. */
  start?: ReactNode;
  actions: NoteActions;
  onMove: (moving: Moving) => void;
}

/** A folder's own page: what is in it, and what links to it with `[[Folder/]]`. */
export function FolderView({ path, tree, start, actions, onMove }: FolderViewProps) {
  const navigate = useNavigate();
  const q = useQuery(folderQuery(path));
  const proper = q.data && q.data.path !== path ? q.data.path : null;
  useEffect(() => {
    if (!proper) return;
    setTabs(replaceTab(getTabs(), folderTab(path), folderTab(proper)));
    void navigate({ to: '/notes', search: { folder: proper }, replace: true });
  }, [navigate, path, proper]);
  const [making, setMaking] = useState(false);

  if (!q.data) {
    if (!q.isError) return <Loader2 className="pg-loading animate-spin" size={18} aria-label="Opening" />;
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="pg-blank">
        <p>{gone ? `There is no folder called “${folderName(path)}”.` : 'Can’t reach your home server right now.'}</p>
        <div className="flex gap-2">
          {gone && <Button onClick={() => void actions.newFolder(path).then(() => q.refetch())}>Make it</Button>}
          <Button
            onClick={() => {
              if (!gone) return void q.refetch();
              setTabs(closeTabs(getTabs(), (k) => k === folderTab(path)));
              actions.goToActive();
            }}
          >
            {gone ? 'Close' : 'Try again'}
          </Button>
        </div>
      </div>
    );
  }
  const { folders, backlinks } = q.data;
  const notes = [...q.data.notes].sort((a, b) => compareNames(a.title, b.title));
  const templates = (tree?.notes ?? []).filter((n) => n.folder.split('/')[0] === TEMPLATES_FOLDER);
  const above = parentFolder(path);
  return (
    <div className="nt-scroll">
      <div className="nt-over">
        {start}
        <span />
        <MenuButton
          label="Folder actions"
          className="ui-button"
          entries={[
            { label: 'Move to…', icon: FolderInput, run: () => onMove({ kind: 'folder', path }) },
            'line',
            { label: 'Delete', icon: Trash2, danger: true, run: () => void actions.removeFolder(path) },
          ]}
        >
          <Ellipsis strokeWidth={1.8} aria-hidden />
        </MenuButton>
      </div>
      <article className="nt-page" data-testid="folder-page">
        <nav className="nt-crumbs" aria-label="Folder">
          <button type="button" onClick={() => actions.openFolder('')}>
            Folders
          </button>
          {above &&
            ancestors(above).map((f) => (
              <button key={f} type="button" onClick={(e) => actions.openFolder(f, { newTab: e.metaKey || e.ctrlKey })}>
                {folderName(f)}
              </button>
            ))}
        </nav>
        <FolderTitle key={path} path={path} actions={actions} />
        <div className="nt-tools">
          <Button icon={SquarePen} onClick={() => void actions.newNote({ folder: path, newTab: false })}>
            New note
          </Button>
          <Button icon={FolderPlus} onClick={() => setMaking(true)}>
            New folder
          </Button>
          {templates.length > 0 && (
            <MenuButton label="New note from a template" className="ui-button" align="start" entries={templates.map((t) => ({ label: t.title, run: () => void actions.newFromTemplate(t.id, path) }))}>
              <LayoutTemplate strokeWidth={1.8} aria-hidden /> From template
            </MenuButton>
          )}
        </div>
        <FolderGrid folders={folders} tree={tree} actions={actions}>
          {making && (
            <FolderName
              onDone={(name) => {
                setMaking(false);
                if (name) void actions.newFolder(`${path}/${name}`);
              }}
            />
          )}
        </FolderGrid>
        <NoteRows notes={notes} actions={actions} />
        {!notes.length && !folders.length && !making && <p className="nt-hint">Nothing in this folder yet.</p>}
        {backlinks.length > 0 && (
          <section className="nt-part">
            <h2>Linked from</h2>
            <NoteRows notes={backlinks} actions={actions} />
          </section>
        )}
      </article>
    </div>
  );
}

/** Nothing open: the folders, and what you wrote in last. */
export function FoldersHome({ tree, start, actions }: { tree: NotesTree | undefined; start?: ReactNode; actions: NoteActions }) {
  const [naming, setNaming] = useState(false);
  const top = (tree?.folders ?? []).filter((f) => !parentFolder(f));
  const recent = [...(tree?.notes ?? [])].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 8);
  return (
    <div className="nt-scroll">
      <div className="nt-over">{start}</div>
      <article className="nt-page" data-testid="notes-home">
        <h1 className="nt-title">Folders</h1>
        <p className="nt-hint">Your notes as files in folders, the way they are on disk.</p>
        <div className="nt-tools">
          <Button icon={SquarePen} onClick={() => void actions.newNote()}>
            New note
          </Button>
          <Button icon={FolderPlus} onClick={() => setNaming(true)}>
            New folder
          </Button>
        </div>
        <FolderGrid folders={top} tree={tree} actions={actions}>
          {naming && (
            <FolderName
              onDone={(name) => {
                setNaming(false);
                if (name) void actions.newFolder(name).then((path) => path && actions.openFolder(path));
              }}
            />
          )}
        </FolderGrid>
        {recent.length > 0 && (
          <section className="nt-part">
            <h2>Changed last</h2>
            <NoteRows notes={recent} actions={actions} where />
          </section>
        )}
      </article>
    </div>
  );
}

function FolderGrid({ folders, tree, actions, children }: { folders: string[]; tree: NotesTree | undefined; actions: NoteActions; children?: ReactNode }) {
  if (!folders.length && !children) return null;
  return (
    <ul className="nt-grid">
      {folders.map((f) => {
        const count = tree ? notesIn(tree, f) : 0;
        return (
          <li key={f}>
            <button type="button" className="ui-card" onClick={(e) => actions.openFolder(f, { newTab: e.metaKey || e.ctrlKey })}>
              <Tile icon="folder" color="gray" />
              <span className="nt-name">{folderName(f)}</span>
              <small>{count || 'empty'}</small>
            </button>
          </li>
        );
      })}
      {children && <li>{children}</li>}
    </ul>
  );
}

function FolderName({ onDone }: { onDone: (name: string) => void }) {
  return (
    <input
      className="field"
      autoFocus
      placeholder="Folder name"
      aria-label="Folder name"
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = '';
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
      onBlur={(e) => onDone(e.target.value.replaceAll('/', ' ').trim())}
    />
  );
}

type Listed = (NoteEntry & { type?: undefined; excerpt?: undefined }) | (ItemSummary & { folder?: undefined });

/** Notes on a line each. A plain click keeps the folders next to the note. */
function NoteRows({ notes, actions, where }: { notes: Listed[]; actions: NoteActions; /** Say which folder each is in. */ where?: boolean }) {
  const kinds = useKinds();
  return (
    <ul className="nt-notes">
      {notes.map((n) => {
        const item = { ...n, type: n.type ?? ('note' as const) };
        const kind = kindOf(item, kinds);
        return (
          <li key={n.id}>
            <RefLink
              to={refOf(n)}
              item={item}
              onClick={(e) => {
                if (e.shiftKey || e.altKey || item.type !== 'note' || !refOf(n).startsWith('item:')) return;
                e.preventDefault();
                actions.openNote(n.id, { newTab: e.metaKey || e.ctrlKey });
              }}
            >
              <Tile icon={kind.icon} color={kind.color} />
              <b>{n.title}</b>
              <small>{[where && n.folder, relTime(n.updated)].filter(Boolean).join(', ')}</small>
              {n.excerpt && <p>{n.excerpt}</p>}
            </RefLink>
          </li>
        );
      })}
    </ul>
  );
}

function FolderTitle({ path, actions }: { path: string; actions: NoteActions }) {
  const name = folderName(path);
  const [v, setV] = useState(name);
  const save = async () => {
    const next = v.replaceAll('/', ' ').trim();
    if (!next || next === name) return setV(name);
    const parent = parentFolder(path);
    if (!(await actions.changeFolder(path, parent ? `${parent}/${next}` : next))) setV(name);
  };
  return (
    <input
      className="nt-title"
      value={v}
      aria-label="Folder name"
      data-testid="folder-title"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') setV(name);
      }}
    />
  );
}
