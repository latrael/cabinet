import { useQuery } from '@tanstack/react-query';
import { Copy, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { canvasesQuery, type CanvasSummary } from '../lib/api.ts';
import { RefLink } from '../lib/go.tsx';
import { openCanvasDialog, toast } from '../lib/store.ts';
import { byRecent, useCanvasActions } from '../canvas/actions.ts';
import { CanvasTilePreview } from '../canvas/CanvasTilePreview.tsx';
import { canvasMeta, editedAgo } from '../canvas/format.ts';
import { MenuButton, RightClick, type MenuEntry } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Button, Tile } from '../ui/ui.tsx';
import '../canvas/canvases-list.css';

const newCanvas = () => openCanvasDialog({ kind: 'new' });

/** `/canvases`: every canvas as a card, the one edited last first, and a place to make a new one. */
export function CanvasesPage() {
  const q = useQuery(canvasesQuery);
  const list = q.data ? byRecent(q.data) : [];
  return (
    <div className="cv-list">
      <header className="cv-list-head">
        <Tile icon="frame" color="teal" size="lg" />
        <h1>Canvases</h1>
        <Button icon={Plus} tone="dark" onClick={newCanvas} data-testid="new-canvas">
          New canvas
        </Button>
      </header>
      {q.isError && (
        <p role="alert" className="text-alert">
          Canvases could not be loaded.
        </p>
      )}
      {q.isSuccess && list.length === 0 && <p className="cv-list-empty">Lay out what you have saved and draw the connections between things.</p>}
      <ul className="cv-tiles" aria-label="Canvases" data-testid="canvas-list">
        {list.map((c) => (
          <CanvasTile key={c.slug} canvas={c} />
        ))}
        {q.isSuccess && (
          <li className="cv-tile-new-cell">
            <button type="button" className="cv-tile-new" onClick={newCanvas} data-testid="new-canvas-tile">
              <Plus strokeWidth={1.8} aria-hidden />
              New canvas
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function CanvasTile({ canvas: c }: { canvas: CanvasSummary }) {
  const actions = useCanvasActions();
  const menuOf = useRefMenu();
  const own: MenuEntry[] = [
    { label: 'Rename', icon: Pencil, run: () => openCanvasDialog({ kind: 'rename', slug: c.slug, name: c.name }) },
    { label: 'Duplicate', icon: Copy, run: () => void actions.duplicate(c.slug).catch((e: Error) => toast(e.message, { tone: 'error' })) },
  ];
  const entries: MenuEntry[] = [
    ...own,
    'line',
    ...menuOf({ ref: `canvas:${c.slug}`, title: c.name, icon: 'frame', color: 'teal' }),
    'line',
    { label: 'Delete…', icon: Trash2, danger: true, run: () => openCanvasDialog({ kind: 'delete', slug: c.slug, name: c.name }) },
  ];
  return (
    <RightClick entries={entries}>
      <li className="ui-card cv-tile" data-canvas={c.slug}>
        <span className="cv-tile-line">
          <Tile icon="frame" color="teal" />
          Canvas
          <time dateTime={c.updated} title={`Edited ${editedAgo(c.updated)}`}>
            {editedAgo(c.updated)}
          </time>
        </span>
        <RefLink to={`canvas:${c.slug}`} className="cv-tile-link">
          {c.name}
        </RefLink>
        <span className="cv-tile-meta">{canvasMeta(c)}</span>
        <CanvasTilePreview preview={c.preview} />
        <MenuButton label={`${c.name}: more`} entries={entries} className="cv-tile-menu">
          <MoreHorizontal strokeWidth={1.8} aria-hidden />
        </MenuButton>
      </li>
    </RightClick>
  );
}
