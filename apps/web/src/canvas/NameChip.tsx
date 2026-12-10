import { useState } from 'react';
import { DropdownMenu } from 'radix-ui';
import { ChevronDown, Copy, Frame, Pencil, Trash2 } from 'lucide-react';
import type { SaveStatus } from './autosave.ts';

interface Props {
  name: string;
  status: SaveStatus;
  onRetry: () => void;
  onRename: (name: string) => Promise<void>;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Canvas name, its menu (rename, duplicate, delete) and the save status. Top left. */
export function NameChip({ name, status, onRetry, onRename, onDuplicate, onDelete }: Props) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);

  const commit = async () => {
    const next = value.trim();
    if (!next || next === name) {
      setEditing(false);
      setValue(name);
      return;
    }
    setBusy(true);
    try {
      await onRename(next);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cv-float cv-name" data-canvas-control data-testid="canvas-name">
      <Frame className="cv-name-icon" size={17} strokeWidth={1.7} aria-hidden />
      {editing ? (
        <input
          className="cv-name-input"
          aria-label="Canvas name"
          autoFocus
          value={value}
          disabled={busy}
          maxLength={200}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setValue(name);
              setEditing(false);
            }
          }}
          size={Math.max(6, value.length + 1)}
        />
      ) : (
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className="cv-name-trigger" aria-label={`${name}, canvas menu`}>
            <h1 className="cv-name-text">{name}</h1>
            <ChevronDown size={15} strokeWidth={1.8} aria-hidden />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="cv-menu" align="start" sideOffset={8}>
              <DropdownMenu.Item
                className="cv-menu-item"
                onSelect={() => {
                  setValue(name);
                  setEditing(true);
                }}
              >
                <Pencil size={14} aria-hidden /> Rename
              </DropdownMenu.Item>
              <DropdownMenu.Item className="cv-menu-item" onSelect={onDuplicate}>
                <Copy size={14} aria-hidden /> Duplicate
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="cv-menu-sep" />
              <DropdownMenu.Item className="cv-menu-item cv-menu-danger" onSelect={onDelete}>
                <Trash2 size={14} aria-hidden /> Delete…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      <span className="cv-status" role="status" data-status={status} data-testid="save-status">
        {status === 'saving' ? (
          'Saving…'
        ) : status === 'error' ? (
          <>
            Couldn’t save.{' '}
            <button type="button" className="cv-retry" onClick={onRetry}>
              Retry
            </button>
          </>
        ) : status === 'conflict' ? (
          'Not saved'
        ) : (
          'Saved'
        )}
      </span>
    </div>
  );
}
