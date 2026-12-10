// The selection bar's buttons, in order. Each card or arrow feature adds its action here:

import type { ReactNode } from 'react';
import { BookOpen, ExternalLink, Palette, Spline, Trash2, type LucideIcon } from 'lucide-react';
import type { CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { ColorPicker } from './ColorPicker.tsx';
import { canvasColorName } from './colors.ts';
import { colorSelection } from './commands.ts';
import { openTarget } from './nodes/index.tsx';
import type { CanvasStore } from './store.ts';

export interface SelectionContext {
  store: CanvasStore;
  /** Selected nodes, in document order. */
  nodes: CanvasNode[];
  items: Record<string, CanvasFileRef>;
  itemFor: (node: CanvasNode) => CanvasFileRef | undefined;
  open: (node: CanvasNode) => void;
  remove: () => void;
  /** Tell screen reader users what happened. */
  announce?: (message: string) => void;
  /** Start an arrow from this card: click (or choose with the arrow keys) a target to finish. */
  connect?: (node: CanvasNode) => void;
  /** Open this library card's item in the reader panel beside the canvas (#43). */
  read?: (node: CanvasNode) => void;
}

export interface SelectionAction {
  id: string;
  label: string;
  icon: LucideIcon;
  tone?: 'danger';
  /** Draw a divider before this button. */
  divider?: boolean;
  /** Shown for this selection? */
  when: (ctx: SelectionContext) => boolean;
  run: (ctx: SelectionContext) => void;
  /** Instead of running at once, the button opens a small popover with this content. */
  popover?: (ctx: SelectionContext, close: () => void) => ReactNode;
}

/** The colour shared by the selected nodes: a value, `undefined` for none, or `null` when they differ. */
export function sharedColor(nodes: CanvasNode[]): string | undefined | null {
  const colors = new Set(nodes.map((n) => (typeof n.color === 'string' && n.color ? n.color : undefined)));
  return colors.size === 1 ? [...colors][0] : null;
}

const single = (ctx: SelectionContext) => ctx.nodes.length === 1;

export const SELECTION_ACTIONS: SelectionAction[] = [
  {
    id: 'open',
    label: 'Open',
    icon: ExternalLink,
    when: (ctx) => single(ctx) && !!openTarget(ctx.nodes[0], ctx.itemFor(ctx.nodes[0])),
    run: (ctx) => ctx.open(ctx.nodes[0]),
  },
  {
    id: 'read',
    label: 'Read',
    icon: BookOpen,
    when: (ctx) => single(ctx) && !!ctx.read && openTarget(ctx.nodes[0], ctx.itemFor(ctx.nodes[0]))?.kind === 'item',
    run: (ctx) => ctx.read?.(ctx.nodes[0]),
  },
  {
    id: 'connect',
    label: 'Connect',
    icon: Spline,
    when: (ctx) => single(ctx) && !!ctx.connect,
    run: (ctx) => ctx.connect?.(ctx.nodes[0]),
  },
  {
    id: 'colour',
    label: 'Colour',
    icon: Palette,
    when: (ctx) => ctx.nodes.length > 0,
    run: () => {},
    popover: (ctx, close) => (
      <ColorPicker
        value={sharedColor(ctx.nodes)}
        onChange={(color) => {
          const n = colorSelection(ctx.store, color);
          if (n) ctx.announce?.(color ? `Coloured ${n === 1 ? 'it' : `${n} cards`} ${canvasColorName(color).toLowerCase()}` : 'Removed the colour');
          close();
        }}
      />
    ),
  },
  {
    id: 'remove',
    label: 'Remove',
    icon: Trash2,
    tone: 'danger',
    divider: true,
    when: (ctx) => ctx.nodes.length > 0,
    run: (ctx) => ctx.remove(),
  },
];
