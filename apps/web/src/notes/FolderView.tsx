import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, Folder, FolderInput, FolderPlus, LayoutTemplate, Loader2, MoreHorizontal, SquarePen, Trash2 } from 'lucide-react';
import { compareNames, folderName, parentFolder, TEMPLATES_FOLDER, type NotesTree } from '@cabinet/core/notes';
import { ApiError } from '../lib/api.ts';
import { relTime } from '../lib/meta.ts';
import type { NoteActions } from './actions.ts';
import { folderQuery } from './api.ts';
import { MenuButton } from './menus.tsx';
import type { Moving } from './MoveDialog.tsx';
import { Crumbs } from './NoteView.tsx';
import { notesIn } from './rows.ts';
import { closeTabs, folderTab, getTabs, replaceTab, setTabs } from './tabs.ts';

/** A folder's own page: what is in it, and what links to it with `[[Folder/]]`. */
export function FolderView({ path, tree, phone, actions, onMove }: { path: string; tree: NotesTree | undefined; phone: boolean; actions: NoteActions; onMove: (moving: Moving) => void }) {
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
    if (!q.isError) return <Loader2 className="nt-loading animate-spin" size={18} aria-label="Opening" />;
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="nt-blank">
        <p>{gone ? `There is no folder called “${folderName(path)}”.` : 'Can’t reach your home server right now.'}</p>
        <div className="flex gap-2">
          {gone && (
            <button className="btn btn-primary" onClick={() => void actions.newFolder(path).then(() => q.refetch())}>
              Make it
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              if (!gone) return void q.refetch();
              setTabs(closeTabs(getTabs(), (k) => k === folderTab(path)));
              actions.goToActive();
            }}
          >
            {gone ? 'Close' : 'Try again'}
          </button>
        </div>
      </div>
    );
  }
  const { folders, backlinks } = q.data;
  const notes = [...q.data.notes].sort((a, b) => compareNames(a.title, b.title));
  const templates = (tree?.notes ?? []).filter((n) => n.folder.split('/')[0] === TEMPLATES_FOLDER);
  return (
    <div className="nt-note">
      <div className="nt-bar">
        {phone && (
          <button type="button" className="nt-iconbtn" onClick={() => actions.openFolder('')} aria-label="All notes">
            <ChevronLeft size={18} aria-hidden />
          </button>
        )}
        <Crumbs folder={parentFolder(path)} actions={actions} />
        <span className="nt-status" />
        <MenuButton
          label="Folder actions"
          entries={[
            { label: 'Move to…', icon: FolderInput, run: () => onMove({ kind: 'folder', path }) },
            'line',
            { label: 'Delete', icon: Trash2, danger: true, run: () => void actions.removeFolder(path, tree ? notesIn(tree, path) : notes.length) },
          ]}
        >
          <MoreHorizontal size={16} aria-hidden />
        </MenuButton>
      </div>
      <div className="nt-body">
        <div className="nt-scroll">
          <article className="nt-page" data-testid="folder-page">
            <FolderTitle key={path} path={path} actions={actions} />
            <div className="nt-folder-tools">
              <button className="btn btn-sm" onClick={() => void actions.newNote({ folder: path, newTab: false })}>
                <SquarePen size={13} aria-hidden /> New note
              </button>
              <button className="btn btn-sm" onClick={() => setMaking(true)}>
                <FolderPlus size={13} aria-hidden /> New folder
              </button>
              {templates.length > 0 && (
                <MenuButton label="New note from a template" className="btn btn-sm" align="start" entries={templates.map((t) => ({ label: t.title, run: () => void actions.newFromTemplate(t.id, path) }))}>
                  <LayoutTemplate size={13} aria-hidden /> From template
                </MenuButton>
              )}
            </div>
            {(folders.length > 0 || making) && (
              <ul className="nt-folder-grid">
                {folders.map((f) => (
                  <li key={f}>
                    <button type="button" className="nt-folder-card" onClick={(e) => actions.openFolder(f, { newTab: e.metaKey || e.ctrlKey })}>
                      <Folder size={16} strokeWidth={1.7} aria-hidden />
                      <span className="nt-name">{folderName(f)}</span>
                      <span className="nt-found-where">{tree ? notesIn(tree, f) || 'empty' : ''}</span>
                    </button>
                  </li>
                ))}
                {making && (
                  <li>
                    <input
                      className="field"
                      autoFocus
                      placeholder="Folder name"
                      aria-label="Folder name"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setMaking(false);
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      onBlur={(e) => {
                        const name = e.target.value.replaceAll('/', ' ').trim();
                        setMaking(false);
                        if (name) void actions.newFolder(`${path}/${name}`);
                      }}
                    />
                  </li>
                )}
              </ul>
            )}
            <ul className="nt-folder-notes">
              {notes.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={(e) => actions.openNote(n.id, { newTab: e.metaKey || e.ctrlKey })}>
                    <span className="nt-folder-note-title">{n.title}</span>
                    <span className="nt-folder-note-date">{relTime(n.updated)}</span>
                    {n.excerpt && <span className="nt-folder-note-text">{n.excerpt}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {!notes.length && !folders.length && !making && <p className="nt-hint">Nothing in this folder yet.</p>}
            {backlinks.length > 0 && (
              <section className="nt-folder-links">
                <h2>Linked from</h2>
                {backlinks.map((b) => (
                  <button key={b.id} type="button" onClick={(e) => actions.openItem(b, { newTab: e.metaKey || e.ctrlKey })}>
                    {b.title}
                  </button>
                ))}
              </section>
            )}
          </article>
        </div>
      </div>
    </div>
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
