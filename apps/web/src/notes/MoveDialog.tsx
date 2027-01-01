import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { Folder, FolderPlus, Folders } from 'lucide-react';
import { folderName, isInFolder, parentFolder } from '@cabinet/core/notes';
import { notesQuery } from './api.ts';
import type { NoteActions } from './actions.ts';
import '../page/page.css';
import '../ui/ui.css';
import './notes.css';

export type Moving = { kind: 'note'; id: string; title: string; folder: string } | { kind: 'folder'; path: string };

/** Pick a folder for a note or a folder, or type the name of a new one. */
export function MoveDialog({ moving, actions, onClose }: { moving: Moving; actions: NoteActions; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const tree = useQuery(notesQuery);
  const from = moving.kind === 'note' ? moving.folder : parentFolder(moving.path);
  const name = moving.kind === 'note' ? moving.title : folderName(moving.path);
  const all = tree.data?.folders ?? [];
  const query = q.trim().replace(/^\/+|\/+$/g, '');
  const options = [
    ...(from && !query ? [{ path: '', label: 'Top level, in no folder', fresh: false }] : []),
    ...all
      .filter((f) => f !== from && !(moving.kind === 'folder' && isInFolder(f, moving.path)) && f.toLowerCase().includes(query.toLowerCase()))
      .map((f) => ({ path: f, label: f, fresh: false })),
    ...(query && !all.some((f) => f.toLowerCase() === query.toLowerCase()) ? [{ path: query, label: `New folder “${query}”`, fresh: true }] : []),
  ];
  const at = Math.min(sel, options.length - 1);
  const go = async (path: string) => {
    onClose();
    if (moving.kind === 'note') await actions.move(moving.id, path);
    else await actions.changeFolder(moving.path, path ? `${path}/${folderName(moving.path)}` : folderName(moving.path));
  };
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="pg-veil" />
        <Dialog.Content aria-describedby={undefined} className="pg-dialog nt-move" data-testid="move-dialog">
          <Dialog.Title>Move “{name}” to</Dialog.Title>
          <input
            className="field"
            autoFocus
            placeholder="Find a folder, or name a new one"
            aria-label="Folder"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setSel(Math.max(0, Math.min(options.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
              } else if (e.key === 'Enter' && options[at]) {
                e.preventDefault();
                void go(options[at].path);
              }
            }}
          />
          <ul className="nt-move-list" role="listbox" aria-label="Folders">
            {options.map((o, i) => {
              const Icon = o.fresh ? FolderPlus : o.path ? Folder : Folders;
              return (
                <li key={o.path + o.fresh} role="option" aria-selected={i === at} className="ui-menu-item" onClick={() => void go(o.path)} onMouseMove={() => setSel(i)}>
                  <Icon strokeWidth={1.8} aria-hidden /> {o.label}
                </li>
              );
            })}
            {!options.length && <li className="nt-hint">No other folders yet. Type a name to make one.</li>}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
