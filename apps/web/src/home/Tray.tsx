// Along the bottom while arranging: every block that can still be added, and how many columns there are.
import { useEffect, useRef, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, CalendarDays, CircleCheck, FolderOpen, Frame, GraduationCap, History, Image, Inbox, Minus, NotebookPen, Plus, Sparkles, Type, type LucideIcon } from 'lucide-react';
import { DAY_KIND } from '@cabinet/core/kinds';
import { MAX_COLUMNS, newBlockId, type BlockType, type HomeBlock } from '@cabinet/core/layout';
import { canvasesQuery } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { PRINTS, printRef } from '../lib/pictures.ts';
import { Menu } from '../ui/menus.tsx';
import { IconButton, Tile } from '../ui/ui.tsx';
import type { Carried } from './Frame.tsx';
import type { Home } from './ops.ts';

/** In the order they are offered. `once`: a second one would show the same. */
const OFFERS: Array<{ type: BlockType; name: string; icon: LucideIcon; once?: boolean }> = [
  { type: 'photo', name: 'Photo', icon: Image },
  { type: 'today', name: 'Today’s note', icon: NotebookPen, once: true },
  { type: 'tasks', name: 'On deck', icon: CircleCheck, once: true },
  { type: 'inbox', name: 'Just in', icon: Inbox, once: true },
  { type: 'pages', name: 'Pages', icon: FolderOpen },
  { type: 'progress', name: 'Progress', icon: GraduationCap },
  { type: 'found', name: 'Found overnight', icon: Sparkles, once: true },
  { type: 'calendar', name: 'Calendar', icon: CalendarDays, once: true },
  { type: 'canvas', name: 'Canvas', icon: Frame },
  { type: 'text', name: 'Text', icon: Type },
  { type: 'past', name: 'From a while ago', icon: History, once: true },
];

interface TrayProps {
  home: Home;
  onAdd: (block: HomeBlock) => void;
  onCarry: (e: PointerEvent<HTMLElement>, what: Carried) => void;
  onColumns: (by: 1 | -1) => void;
}

export function Tray({ home, onAdd, onCarry, onColumns }: TrayProps) {
  const kinds = useKinds();
  const canvases = useQuery(canvasesQuery).data;
  const blocks = home.flatMap((c) => c.blocks);
  const make = (type: BlockType, more: Partial<HomeBlock> = {}): HomeBlock => ({ id: newBlockId(type, home), type, ...more });
  const fresh = (type: BlockType): HomeBlock => {
    // A picture, or a canvas, that isn't on Home yet.
    if (type === 'photo') return make(type, { src: printRef(PRINTS.find((p) => !blocks.some((b) => b.src === printRef(p))) ?? PRINTS[0]), height: 180 });
    if (type === 'canvas') return make(type, { canvas: canvases?.find((c) => !blocks.some((b) => b.canvas === c.slug))?.slug });
    return make(type, type === 'pages' ? { items: [] } : {});
  };

  // Messages come up above it.
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const sized = new ResizeObserver(() => root.style.setProperty('--toast-lift', `${el.current?.offsetHeight ?? 0}px`));
    sized.observe(el.current!);
    return () => {
      sized.disconnect();
      root.style.removeProperty('--toast-lift');
    };
  }, []);

  return (
    <div ref={el} className="hm-tray" role="group" aria-label="Add to Home" data-testid="home-tray">
      {OFFERS.filter((o) => !o.once || !blocks.some((b) => b.type === o.type)).map(({ type, name, icon: Icon }) => (
        <button key={type} type="button" title="Press to add it, or drag it where you want it" onClick={() => onAdd(fresh(type))} onPointerDown={(e) => onCarry(e, { name, icon: Icon, make: () => fresh(type) })}>
          <Icon strokeWidth={1.8} aria-hidden />
          {name}
        </button>
      ))}
      <Menu
        align="center"
        entries={kinds
          .filter((k) => k.id !== DAY_KIND)
          .map((k) => ({ label: k.plural, face: <Tile icon={k.icon} color={k.color} />, run: () => onAdd(make('kind', { kind: k.id, view: k.covers ? 'cards' : 'list', limit: k.covers ? 3 : 5 })) }))}
      >
        <button type="button">
          <Box strokeWidth={1.8} aria-hidden />A kind
        </button>
      </Menu>
      <span className="hm-columns" role="group" aria-label="Columns">
        <IconButton icon={Minus} label="One column less" disabled={home.length <= 1} onClick={() => onColumns(-1)} />
        {home.length} {home.length === 1 ? 'column' : 'columns'}
        <IconButton icon={Plus} label="One column more" disabled={home.length >= MAX_COLUMNS} onClick={() => onColumns(1)} />
      </span>
    </div>
  );
}
