import { useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight, File, Library, Maximize, PanelsTopLeft, Pencil, Spline, SquareDashed, Trash2, Type, Workflow } from 'lucide-react';
import type { CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { refOf, useGo } from '../lib/go.tsx';
import { RightClick, type MenuEntry } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { cards, type CreateKind } from './commands.ts';
import type { Point } from './geometry.ts';
import { isBackLayer, isEditable, openTarget } from './nodes/index.tsx';
import type { CanvasStore } from './store.ts';

interface Props {
  store: CanvasStore;
  itemFor: (node: CanvasNode) => CanvasFileRef | undefined;
  clientToWorld: (x: number, y: number) => Point;
  open: (id: string) => void;
  connect: (id: string) => void;
  remove: () => void;
  place: (kind: CreateKind, at: Point) => void;
  group: () => void;
  openLibrary: () => void;
  tidy: () => void;
  fit: () => void;
  /** The canvas viewport. */
  children: ReactNode;
}

/** The right click menu of the canvas: for the card under the pointer, the selection, or the canvas itself. */
export function CanvasMenu({ store, itemFor, clientToWorld, open, connect, remove, place, group, openLibrary, tidy, fit, children }: Props) {
  const go = useGo();
  const refMenu = useRefMenu();
  const [at, setAt] = useState<{ node?: CanvasNode; point: Point }>({ point: [0, 0] });

  const entries = (): MenuEntry[] => {
    const { node, point } = at;
    if (!node) {
      return [
        { label: 'Text card', icon: File, run: () => place('text', point) },
        { label: 'Free text', icon: Type, run: () => place('plain', point) },
        { label: 'Group', icon: SquareDashed, run: () => place('group', point) },
        { label: 'Add from library', icon: Library, hint: 'L', run: openLibrary },
        'line',
        { label: 'Tidy up', icon: Workflow, hint: '⇧T', run: tidy },
        { label: 'Zoom to fit', icon: Maximize, run: fit },
      ];
    }
    const removing: MenuEntry = { label: 'Remove from canvas', icon: Trash2, danger: true, run: remove };
    if (store.selection.size > 1) return [{ head: cards(store.selection.size) }, { label: 'Put in a group', icon: SquareDashed, hint: 'G', run: group }, 'line', removing];
    const item = itemFor(node);
    const target = openTarget(node, item);
    const own: MenuEntry[] = ['line', { label: 'Connect to another card', icon: Spline, hint: 'C', run: () => connect(node.id) }, removing];
    if (target?.kind === 'item' && item && !item.missing) {
      const ref = refOf(item);
      return [
        { label: 'Open', icon: ArrowUpRight, run: () => open(node.id) },
        { label: 'Open in new tab', icon: PanelsTopLeft, run: () => go(ref, 'tab', { item }) },
        ...refMenu({ ref, title: item.title, icon: '', color: 'gray' }, { tab: true }),
        ...own,
      ];
    }
    return [
      isEditable(node) && { label: isBackLayer(node) ? 'Rename' : 'Edit', icon: Pencil, hint: '↵', run: () => open(node.id) },
      target?.kind === 'url' && { label: 'Open', icon: ArrowUpRight, run: () => open(node.id) },
      ...own,
    ];
  };

  const onContextMenuCapture = (e: MouseEvent) => {
    // Text being typed keeps the browser's own menu.
    if ((e.target as Element).closest('textarea, input')) return e.stopPropagation();
    const id = (e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
    const node = id ? store.doc.nodes.find((n) => n.id === id) : undefined;
    if (node && !store.selection.has(node.id)) store.select([node.id]);
    setAt({ node, point: clientToWorld(e.clientX, e.clientY) });
  };

  return (
    <RightClick entries={entries()}>
      <div className="contents" onContextMenuCapture={onContextMenuCapture}>
        {children}
      </div>
    </RightClick>
  );
}
