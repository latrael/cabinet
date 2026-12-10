// The selection bar's buttons, in order. Each card or arrow feature adds its action here:
// Connect (#35) and Colour (#34) are listed but not available yet, so they are hidden.

import { ExternalLink, Palette, Spline, Trash2, type LucideIcon } from 'lucide-react';
import type { CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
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
    id: 'connect',
    label: 'Connect',
    icon: Spline,
    when: () => false, // arrows: #35
    run: () => {},
  },
  {
    id: 'colour',
    label: 'Colour',
    icon: Palette,
    when: () => false, // colours: #34
    run: () => {},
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
