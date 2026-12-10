import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { DropdownMenu } from 'radix-ui';
import { Copy, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { canvasesQuery, type CanvasSummary } from '../lib/api.ts';
import { openCanvasDialog, toast } from '../lib/store.ts';
import { byRecent, useCanvasActions } from '../canvas/actions.ts';
import { CanvasTilePreview } from '../canvas/CanvasTilePreview.tsx';
import { canvasMeta } from '../canvas/format.ts';
import '../canvas/canvases-list.css';

/** `/canvases`: every canvas as a tile, most recently edited first, plus a New canvas tile. */
export function CanvasesPage() {
  const q = useQuery(canvasesQuery);
  const list = q.data ? byRecent(q.data) : [];
  return (
    <div>
      <header className="mb-6 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="font-serif text-[30px] leading-tight">Canvases</h1>
          <p className="text-[14px] text-faded">Open spaces for arranging items and drawing the connections between them.</p>
        </div>
        <button className="btn btn-primary" onClick={() => openCanvasDialog({ kind: 'new' })} data-testid="new-canvas">
          <Plus size={14} aria-hidden /> New canvas
        </button>
      </header>
      {q.isError && (
        <p role="alert" className="text-[14px] text-alert">
          Canvases could not be loaded.
        </p>
      )}
      <ul className="cv-tiles" aria-label="Canvases" data-testid="canvas-list">
        {list.map((c) => (
          <CanvasTile key={c.slug} canvas={c} />
        ))}
        {q.isSuccess && (
          <li className="cv-tile-new-cell">
            <button type="button" className="cv-tile-new" onClick={() => openCanvasDialog({ kind: 'new' })} data-testid="new-canvas-tile">
              <Plus size={22} strokeWidth={1.5} aria-hidden />
              <span>New canvas</span>
            </button>
            {list.length === 0 && <p className="cv-tiles-empty">Lay out what you have saved and draw the connections between things.</p>}
          </li>
        )}
      </ul>
    </div>
  );
}

function CanvasTile({ canvas: c }: { canvas: CanvasSummary }) {
  const actions = useCanvasActions();
  return (
    <li className="cv-tile" data-canvas={c.slug}>
      <Link to="/canvases/$slug" params={{ slug: c.slug }} className="cv-tile-link">
        <CanvasTilePreview preview={c.preview} />
        <span className="cv-tile-name">{c.name}</span>
        <span className="cv-tile-meta">{canvasMeta(c)}</span>
      </Link>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="cv-tile-menu" aria-label={`${c.name}: more`}>
          <MoreHorizontal size={16} aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="cv-menu" align="end" sideOffset={6}>
            <DropdownMenu.Item className="cv-menu-item" onSelect={() => openCanvasDialog({ kind: 'rename', slug: c.slug, name: c.name })}>
              <Pencil size={14} aria-hidden /> Rename
            </DropdownMenu.Item>
            <DropdownMenu.Item className="cv-menu-item" onSelect={() => void actions.duplicate(c.slug).catch((e) => toast(e.message, { tone: 'error' }))}>
              <Copy size={14} aria-hidden /> Duplicate
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="cv-menu-sep" />
            <DropdownMenu.Item className="cv-menu-item cv-menu-danger" onSelect={() => openCanvasDialog({ kind: 'delete', slug: c.slug, name: c.name })}>
              <Trash2 size={14} aria-hidden /> Delete…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </li>
  );
}
