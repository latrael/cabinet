import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Columns2, Copy, Ellipsis, FolderInput, FolderPlus, LayoutTemplate, PanelLeftClose, PencilLine, Plus, Search, SquareArrowOutUpRight, SquarePen, Trash2, X } from 'lucide-react';
import { kindOf } from '@cabinet/core/kinds';
import { folderName, isInFolder, parentFolder, TEMPLATES_FOLDER, type NoteEntry, type NotesTree } from '@cabinet/core/notes';
import { api, type SearchHit } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { dragRef, howOf, useGo, type How } from '../lib/go.tsx';
import { MOD } from '../lib/meta.ts';
import { toast } from '../lib/store.ts';
import { MenuButton, RightClick, type MenuEntry } from '../ui/menus.tsx';
import { IconButton, Tile } from '../ui/ui.tsx';
import type { NoteActions } from './actions.ts';
import type { Moving } from './MoveDialog.tsx';
import { ancestors, treeRows, type TreeRow } from './rows.ts';
import { folderTab, noteKey, type TabKey } from '../shell/tabs.ts';

const OPEN = 'cabinet.notes.open';
const NOTE = 'application/x-cabinet-note';
const FOLDER = 'application/x-cabinet-folder';

function loadOpen(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** What a drag carries. The browser hides the values until the drop, so what is dragged is kept here. */
let dragged: { kind: 'note'; note: NoteEntry } | { kind: 'folder'; path: string } | null = null;

export interface TreeProps {
  tree: NotesTree | undefined;
  /** The note or folder on screen. */
  active: TabKey | null;
  /** Its folder: where new notes go, and what is kept open in the tree. */
  folder: string;
  actions: NoteActions;
  onMove: (moving: Moving) => void;
  onFold: () => void;
}

/** The folders and notes on the left. */
export function Tree({ tree, active, folder, actions, onMove, onFold }: TreeProps) {
  const [open, setOpen] = useState(loadOpen);
  /** The row being renamed (a tab key), or `new:<parent>` for a folder that is being named. */
  const [editing, setEditing] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const go = useGo();
  const list = useRef<HTMLDivElement>(null);
  const hover = useRef<{ path: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const setFolders = (change: (s: Set<string>) => void) =>
    setOpen((cur) => {
      const next = new Set(cur);
      change(next);
      try {
        localStorage.setItem(OPEN, JSON.stringify([...next]));
      } catch {
        /* the tree still works, it just won't remember */
      }
      return next;
    });
  const expand = (path: string) => setFolders((s) => ancestors(path).forEach((f) => s.add(f)));
  const toggle = (path: string) => setFolders((s) => void (s.delete(path) || s.add(path)));

  // Open the folders around what is on screen, once each time it changes.
  const around = active?.startsWith('folder:') ? parentFolder(folder) : folder;
  useEffect(() => {
    if (around) expand(around);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, around]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const rows = useMemo(() => (tree ? treeRows(tree, (f) => open.has(f)) : []), [tree, open]);
  const templates = (tree?.notes ?? []).filter((n) => n.folder.split('/')[0] === TEMPLATES_FOLDER);

  const nameFolder = (parent: string) => {
    if (parent) expand(parent);
    setQuery('');
    setEditing(`new:${parent}`);
  };
  const createNamed = async (parent: string, name: string) => {
    setEditing(null);
    if (!name.trim()) return;
    const path = await actions.newFolder(parent ? `${parent}/${name.replaceAll('/', ' ')}` : name.replaceAll('/', ' '));
    if (path) expand(path);
  };

  // ---------------------------------------------------------------- menus

  const fromTemplate = (to: string): MenuEntry[] =>
    templates.length
      ? templates.map((t) => ({ label: t.title, icon: LayoutTemplate, run: () => void actions.newFromTemplate(t.id, to) }))
      : [{ label: 'Add starter templates (lecture, reading, problem set)', icon: LayoutTemplate, run: () => void actions.addStarterTemplates() }];

  const menuFor = (row: TreeRow): MenuEntry[] =>
    row.kind === 'folder'
      ? [
          { label: 'New note', icon: SquarePen, run: () => void actions.newNote({ folder: row.path }) },
          { label: 'New folder inside', icon: FolderPlus, run: () => nameFolder(row.path) },
          'line',
          { label: 'Open folder page', icon: SquareArrowOutUpRight, run: () => actions.openFolder(row.path) },
          { label: 'Copy link', icon: Copy, run: () => copyLink(`${row.path}/`) },
          { label: 'Rename', icon: PencilLine, run: () => setEditing(folderTab(row.path)) },
          { label: 'Move to…', icon: FolderInput, run: () => onMove({ kind: 'folder', path: row.path }) },
          'line',
          { label: 'Delete', icon: Trash2, danger: true, run: () => void actions.removeFolder(row.path) },
        ]
      : [
          { label: 'Open in a new tab', icon: SquareArrowOutUpRight, run: () => actions.openNote(row.note.id, { newTab: true }) },
          { label: 'Open beside', icon: Columns2, run: () => activate(row, 'beside') },
          { label: 'Copy link', icon: Copy, run: () => copyLink(row.note.slug) },
          { label: 'Rename', icon: PencilLine, run: () => setEditing(noteKey(row.note.id)) },
          { label: 'Move to…', icon: FolderInput, run: () => onMove({ kind: 'note', id: row.note.id, title: row.note.title, folder: row.note.folder }) },
          'line',
          { label: 'Delete', icon: Trash2, danger: true, run: () => void actions.removeNote(row.note.id, row.note.title) },
        ];

  // ---------------------------------------------------------------- drag and drop

  const canDrop = (to: string) => !!dragged && (dragged.kind === 'note' ? dragged.note.folder !== to : !isInFolder(to, dragged.path) && parentFolder(dragged.path) !== to);
  const dropTarget = (to: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(NOTE) && !e.dataTransfer.types.includes(FOLDER)) return;
      e.stopPropagation();
      if (to && hover.current?.path !== to && !open.has(to)) {
        if (hover.current) clearTimeout(hover.current.timer);
        hover.current = { path: to, timer: setTimeout(() => expand(to), 700) };
      }
      if (!canDrop(to)) return setDropOn(null);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropOn(to);
    },
    onDrop: (e: DragEvent) => {
      const what = dragged;
      endDrag();
      if (!what || !(what.kind === 'note' ? what.note.folder !== to : !isInFolder(to, what.path) && parentFolder(what.path) !== to)) return;
      e.preventDefault();
      e.stopPropagation();
      if (what.kind === 'note') void actions.move(what.note.id, to);
      else void actions.changeFolder(what.path, to ? `${to}/${folderName(what.path)}` : folderName(what.path));
      if (to) expand(to);
    },
  });
  const endDrag = () => {
    dragged = null;
    setDropOn(null);
    if (hover.current) clearTimeout(hover.current.timer);
    hover.current = null;
  };
  const startDrag = (e: DragEvent, row: TreeRow) => {
    dragged = row.kind === 'note' ? { kind: 'note', note: row.note } : { kind: 'folder', path: row.path };
    // Onto the pins, or onto a canvas.
    dragRef(e, row.kind === 'note' ? noteKey(row.note.id) : folderTab(row.path), row.kind === 'note' ? row.note : undefined);
    e.dataTransfer.setData(row.kind === 'note' ? NOTE : FOLDER, row.kind === 'note' ? row.note.id : row.path);
    // Dropped in the text of a note, it becomes a link.
    e.dataTransfer.setData('text/plain', row.kind === 'note' ? `[[${row.note.slug}]]` : `[[${row.path}/]]`);
  };

  // ---------------------------------------------------------------- keyboard

  const onKey = (e: KeyboardEvent<HTMLElement>, row: TreeRow) => {
    if (e.target !== e.currentTarget) return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const at = all.indexOf(e.currentTarget);
    const focus = (i: number) => all[Math.max(0, Math.min(all.length - 1, i))]?.focus();
    const key = row.kind === 'folder' ? folderTab(row.path) : noteKey(row.note.id);
    if (e.key === 'ArrowDown') focus(at + 1);
    else if (e.key === 'ArrowUp') focus(at - 1);
    else if (e.key === 'Home') focus(0);
    else if (e.key === 'End') focus(all.length - 1);
    else if (e.key === 'ArrowRight' && row.kind === 'folder') {
      if (row.open) focus(at + 1);
      else toggle(row.path);
    } else if (e.key === 'ArrowLeft') {
      if (row.kind === 'folder' && row.open) toggle(row.path);
      else {
        const parent = row.kind === 'folder' ? parentFolder(row.path) : row.note.folder;
        all.find((el) => el.dataset.folder === parent)?.focus();
      }
    } else if (e.key === 'Enter' || e.key === ' ') activate(row, howOf(e));
    else if (e.key === 'F2') setEditing(key);
    else if (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey)) {
      if (row.kind === 'folder') void actions.removeFolder(row.path);
      else void actions.removeNote(row.note.id, row.note.title);
    } else return;
    e.preventDefault();
  };
  const activate = (row: TreeRow, how?: How) => {
    if (row.kind === 'note' && how === 'beside') go(noteKey(row.note.id), how, { item: { type: 'note' } });
    else if (row.kind === 'note') actions.openNote(row.note.id, { newTab: how === 'tab' });
    else if (how) actions.openFolder(row.path, { newTab: how === 'tab' });
    else toggle(row.path);
  };

  // ---------------------------------------------------------------- drawing

  const focusable = rows.some((r) => (r.kind === 'folder' ? folderTab(r.path) : noteKey(r.note.id)) === active) ? active : null;
  const drawn: ReactNode[] = [];
  const naming = (parent: string, depth: number) => (
    <div key="new" className="nt-row" style={{ '--depth': depth } as React.CSSProperties}>
      <span className="nt-chevron">
        <ChevronRight aria-hidden />
      </span>
      <NameField initial="" label="Folder name" placeholder="Folder name" onDone={(name) => void createNamed(parent, name ?? '')} />
    </div>
  );
  if (editing === 'new:') drawn.push(naming('', 0));
  rows.forEach((row, i) => {
    const key = row.kind === 'folder' ? folderTab(row.path) : noteKey(row.note.id);
    const target = row.kind === 'folder' ? row.path : row.note.folder;
    const name = row.kind === 'folder' ? row.name : row.note.title;
    drawn.push(
      <RightClick key={key} entries={menuFor(row)}>
        <div
          role="treeitem"
          aria-level={row.depth + 1}
          aria-selected={key === active}
          aria-expanded={row.kind === 'folder' ? row.open : undefined}
          aria-label={name}
          tabIndex={key === focusable || (!focusable && i === 0) ? 0 : -1}
          className="nt-row"
          data-kind={row.kind}
          data-folder={row.kind === 'folder' ? row.path : undefined}
          data-drop={dropOn !== null && row.kind === 'folder' && dropOn === row.path ? '' : undefined}
          style={{ '--depth': row.depth } as React.CSSProperties}
          title={name}
          draggable={editing !== key}
          onDragStart={(e) => startDrag(e, row)}
          onDragEnd={endDrag}
          {...dropTarget(target)}
          onClick={(e) => editing !== key && activate(row, howOf(e))}
          onAuxClick={(e) => e.button === 1 && activate(row, 'tab')}
          onDoubleClick={() => setEditing(key)}
          onKeyDown={(e) => onKey(e, row)}
        >
          {row.kind === 'folder' ? (
            <button
              type="button"
              tabIndex={-1}
              className="nt-chevron"
              data-open={row.open || undefined}
              aria-label={row.open ? `Close ${row.name}` : `Open ${row.name}`}
              onClick={(e) => {
                e.stopPropagation();
                toggle(row.path);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <ChevronRight aria-hidden />
            </button>
          ) : (
            <NoteTile note={row.note} />
          )}
          {editing === key ? (
            <NameField
              initial={name}
              label="Name"
              onDone={(v) => {
                setEditing(null);
                const next = v?.trim();
                if (!next || next === name) return;
                if (row.kind === 'note') void actions.renameNote(row.note.id, next);
                else {
                  const parent = parentFolder(row.path);
                  const clean = next.replaceAll('/', ' ');
                  const path = parent ? `${parent}/${clean}` : clean;
                  setFolders((s) => [...s].forEach((f) => isInFolder(f, row.path) && s.add(path + f.slice(row.path.length))));
                  void actions.changeFolder(row.path, path);
                }
              }}
            />
          ) : (
            <span className="nt-name">{name}</span>
          )}
          {editing !== key && (
            <span className="nt-row-actions">
              {row.kind === 'folder' && (
                <IconButton
                  icon={Plus}
                  label={`New note in ${row.name}`}
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!row.open) toggle(row.path);
                    void actions.newNote({ folder: row.path });
                  }}
                />
              )}
              <MenuButton label={`More for ${name}`} entries={menuFor(row)}>
                <Ellipsis strokeWidth={1.8} aria-hidden />
              </MenuButton>
            </span>
          )}
        </div>
      </RightClick>,
    );
    if (row.kind === 'folder' && editing === `new:${row.path}`) drawn.push(naming(row.path, row.depth + 1));
  });

  return (
    <>
      <header className="nt-tree-head">
        <button type="button" className="nt-tree-title" aria-current={active ? undefined : 'page'} onClick={() => actions.openFolder('')}>
          Folders
        </button>
        <IconButton icon={SquarePen} label="New note" title={folder ? `New note in ${folderName(folder)}` : 'New note'} onClick={() => void actions.newNote({ folder })} />
        <IconButton icon={FolderPlus} label="New folder" onClick={() => nameFolder('')} />
        <MenuButton label="New note from a template" entries={fromTemplate(folder.split('/')[0] === TEMPLATES_FOLDER ? '' : folder)}>
          <LayoutTemplate strokeWidth={1.8} aria-hidden />
        </MenuButton>
        <IconButton icon={PanelLeftClose} className="nt-fold" label="Hide folders" title={`Hide folders (⇧ ${MOD} \\)`} onMouseDown={(e) => e.preventDefault()} onClick={onFold} />
      </header>
      <div className="ui-group nt-filter">
        <Search strokeWidth={1.8} aria-hidden />
        <input
          type="search"
          placeholder="Find in notes"
          aria-label="Find in notes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
        />
        {query && (
          <IconButton icon={X} label="Clear" onClick={() => setQuery('')} />
        )}
      </div>
      {query.trim() ? (
        <Found query={query.trim()} tree={tree} active={active} actions={actions} />
      ) : (
        <div className="nt-list" role="tree" aria-label="Folders" ref={list} data-testid="notes-tree" data-drop={dropOn === '' ? '' : undefined} {...dropTarget('')} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropOn(null)}>
          {drawn}
          {tree && !rows.length && !editing && <p className="nt-hint">No notes yet. Make a folder for a course, or start with a note.</p>}
        </div>
      )}
    </>
  );
}

function NoteTile({ note }: { note: NoteEntry }) {
  const kind = kindOf({ type: 'note', kind: note.kind }, useKinds());
  return <Tile icon={kind.icon} color={kind.color} size="xs" />;
}

function copyLink(target: string) {
  void navigator.clipboard.writeText(`[[${target}]]`).then(
    () => toast(`Copied [[${target}]]`, { tone: 'ok' }),
    () => toast('Couldn’t copy the link', { tone: 'error' }),
  );
}

/** A name being typed in the tree. Enter and leaving the field keep it, Esc doesn't (`null`). */
function NameField({ initial, label, placeholder, onDone }: { initial: string; label: string; placeholder?: string; onDone: (value: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  useEffect(() => {
    // After the menu that opened it has closed and let go of the focus.
    const t = setTimeout(() => {
      input.current?.focus();
      input.current?.select();
    }, 0);
    return () => clearTimeout(t);
  }, []);
  return (
    <input
      ref={input}
      className="nt-name-field"
      defaultValue={initial}
      placeholder={placeholder}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
    />
  );
}

/** Notes by title as you type, then notes that say it in their text. */
function Found({ query, tree, active, actions }: { query: string; tree: NotesTree | undefined; active: TabKey | null; actions: NoteActions }) {
  const [q, setQ] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setQ(query), 150);
    return () => clearTimeout(t);
  }, [query]);
  const text = useQuery({
    queryKey: ['notes', 'search', q],
    queryFn: () => api<{ hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}&type=note&mode=keyword&limit=40`),
    placeholderData: (prev) => prev,
  });
  const lower = query.toLowerCase();
  const byName = (tree?.notes ?? []).filter((n) => n.title.toLowerCase().includes(lower));
  const folders = (tree?.folders ?? []).filter((f) => folderName(f).toLowerCase().includes(lower));
  const shown = new Set(byName.map((n) => n.id));
  const known = new Map((tree?.notes ?? []).map((n) => [n.id, n]));
  const inText = (text.data?.hits ?? []).flatMap((h) => (shown.has(h.item.id) ? [] : (known.get(h.item.id) ?? [])));
  const row = (n: NoteEntry) => (
    <button key={n.id} type="button" className="nt-found" aria-current={noteKey(n.id) === active || undefined} onClick={(e) => actions.openNote(n.id, { newTab: e.metaKey || e.ctrlKey })}>
      <NoteTile note={n} />
      <span className="nt-name">{n.title}</span>
      {n.folder && <small>{n.folder}</small>}
    </button>
  );
  return (
    <div className="nt-list" data-testid="notes-found">
      {folders.map((f) => (
        <button key={f} type="button" className="nt-found" onClick={(e) => actions.openFolder(f, { newTab: e.metaKey || e.ctrlKey })}>
          <Tile icon="folder" color="gray" size="xs" />
          <span className="nt-name">{folderName(f)}/</span>
          {parentFolder(f) && <small>{parentFolder(f)}</small>}
        </button>
      ))}
      {byName.map(row)}
      {inText.length > 0 && <p className="nt-found-head">In the text</p>}
      {inText.map(row)}
      {!folders.length && !byName.length && !inText.length && !text.isFetching && <p className="nt-hint">No notes match “{query}”.</p>}
    </div>
  );
}
