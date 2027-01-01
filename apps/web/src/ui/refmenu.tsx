// The menus that are the same wherever something shows up: what you can do with it, and what you can make.
import { useCallback } from 'react';
import { ArrowUpRight, CircleCheck, Columns2, Copy, Link2, PanelsTopLeft, Pin, PinOff, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { DAY_KIND, NOTE_KIND } from '@cabinet/core/kinds';
import { api } from '../lib/api.ts';
import { useKinds, usePins } from '../lib/base.ts';
import { canOpenBeside } from '../shell/beside.ts';
import { placeRef, refHref, useGo, useMake, type RefInfo } from '../lib/go.tsx';
import { getUi, openCapture, toast } from '../lib/store.ts';
import type { MenuEntry } from './menus.tsx';
import { Tile } from './ui.tsx';

interface RefMenuOptions {
  /** The page's own entries, in the middle. */
  more?: MenuEntry[];
  /** For a tab: it is open already, and deleting doesn't belong there. */
  tab?: boolean;
}

/** What you can do with something: open it elsewhere, pin it, copy its link, delete it. */
export function useRefMenu(): (info: RefInfo, opts?: RefMenuOptions) => MenuEntry[] {
  const go = useGo();
  const qc = useQueryClient();
  const { isPinned, toggle } = usePins();
  return useCallback(
    (info, { more = [], tab } = {}) => {
      const { ref, item } = info;
      const pinned = isPinned(ref);
      return [
        !tab && { label: 'Open in new tab', icon: PanelsTopLeft, hint: '⌘ click', run: () => go(ref, 'tab', { item }) },
        canOpenBeside(ref) && { label: 'Open beside', icon: Columns2, hint: '⇧ click', run: () => go(ref, 'beside', { item }) },
        !!item?.url && { label: 'Open the original', icon: ArrowUpRight, run: () => void window.open(item.url, '_blank', 'noopener') },
        'line',
        { label: pinned ? 'Unpin' : 'Pin to sidebar', icon: pinned ? PinOff : Pin, run: () => void toggle(ref) },
        { label: 'Copy link', icon: Copy, run: () => void navigator.clipboard.writeText(new URL(refHref(placeRef(ref), item), location.href).href).then(() => toast('Copied the link', { tone: 'ok' })) },
        ...more,
        !!item && !tab && 'line',
        !!item &&
          !tab && {
          label: 'Delete',
          icon: Trash2,
          danger: true,
          run: () => {
            if (!confirm(`Delete “${info.title}”? The library’s history keeps a copy.`)) return;
            void api(`/api/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' }).then(
              () => {
                toast(`Deleted “${info.title}”`);
                void qc.invalidateQueries();
              },
              (e: Error) => toast(e.message, { tone: 'error' }),
            );
          },
        },
      ];
    },
    [go, isPinned, qc, toggle],
  );
}

/** Everything you can make: one of each kind, a task, a canvas, or something saved from the web. */
export function useNewMenu(): MenuEntry[] {
  const kinds = useKinds();
  const make = useMake();
  return [
    ...kinds
      .filter((k) => k.id !== DAY_KIND && (k.folder || k.id === NOTE_KIND || !k.types?.length))
      .map((k): MenuEntry => ({ label: k.name, face: <Tile icon={k.icon} color={k.color} />, run: () => void make(k.id, k.id === NOTE_KIND && getUi().folder ? { folder: getUi().folder } : {}) })),
    { label: 'Canvas', face: <Tile icon="frame" color="teal" />, run: () => void make('canvas') },
    'line',
    { label: 'Task', icon: CircleCheck, run: () => void make('task') },
    { label: 'Save a link or a file', icon: Link2, run: () => openCapture() },
  ];
}
