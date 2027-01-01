import { useState } from 'react';
import { DropdownMenu } from 'radix-ui';
import { Check, ChevronDown, Copy, Frame, ImageDown, Pencil, Trash2 } from 'lucide-react';
import type { SaveStatus } from './autosave.ts';
import { ExportDialog } from './ExportDialog.tsx';
import type { ExportSource } from './export-render.tsx';

interface Props {
  name: string;
  status: SaveStatus;
  onRetry: () => void;
  onRename: (name: string) => Promise<void>;
  onDuplicate: () => void;
  onDelete: () => void;
  /** The canvas to export (#50), read when Export… is chosen. Without it there is no Export item. */
  exportSource?: () => ExportSource;
  /** Arrows between library items are written into the notes as `[[links]]` (#48). Without `onLinkNotes` there is no switch. */
  linkNotes?: boolean;
  onLinkNotes?: (on: boolean) => void;
}

/** The canvas's name with its menu (rename, duplicate, export, delete), and above it whether it is saved. Top left. */
export function NameChip({ name, status, onRetry, onRename, onDuplicate, onDelete, exportSource, linkNotes = false, onLinkNotes }: Props) {
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState<ExportSource | null>(null);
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
    <div className="cv-name" data-canvas-control data-testid="canvas-name">
      <div className="cv-name-line">
        <span className="ui-pill c-teal" data-size="sm">
          <Frame strokeWidth={1.8} aria-hidden /> Canvas
        </span>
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
            <ChevronDown size={16} strokeWidth={1.8} aria-hidden />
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
              {exportSource && (
                <DropdownMenu.Item className="cv-menu-item" onSelect={() => setExporting(exportSource())} data-testid="canvas-export">
                  <ImageDown size={14} aria-hidden /> Export…
                </DropdownMenu.Item>
              )}
              {onLinkNotes && (
                <>
                  <DropdownMenu.Separator className="cv-menu-sep" />
                  <DropdownMenu.CheckboxItem
                    className="cv-menu-item cv-menu-check"
                    checked={linkNotes}
                    onCheckedChange={(on) => onLinkNotes(on === true)}
                    title="Arrows between your notes add [[links]] to them, so they show in backlinks and the graph. Saved sources are never changed."
                    data-testid="canvas-link-notes"
                  >
                    <span className="cv-menu-check-box" aria-hidden>
                      <DropdownMenu.ItemIndicator>
                        <Check size={14} strokeWidth={2} />
                      </DropdownMenu.ItemIndicator>
                    </span>
                    Link notes from arrows
                  </DropdownMenu.CheckboxItem>
                </>
              )}
              <DropdownMenu.Separator className="cv-menu-sep" />
              <DropdownMenu.Item className="cv-menu-item cv-menu-danger" onSelect={onDelete}>
                <Trash2 size={14} aria-hidden /> Delete…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      {exportSource && <ExportDialog source={exporting} onClose={() => setExporting(null)} />}
    </div>
  );
}
