import { useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { Bell, Check, ChevronRight, Ellipsis, Monitor, Moon, PanelLeft, Plus, Search, Settings, SlidersHorizontal, Sun, SwatchBook, UserRound } from 'lucide-react';
import { addDays } from '@cabinet/core/days';
import { DAY_KIND, isResting, type Kind } from '@cabinet/core/kinds';
import type { Ref } from '@cabinet/core/layout';
import { byRecent } from '../canvas/actions.ts';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import { FoundList, useFinds } from '../home/Found.tsx';
import { api, canvasesQuery, todayQuery } from '../lib/api.ts';
import { tasksQuery, useKindsView, useOfKind, usePins, useToday } from '../lib/base.ts';
import { itemInfo, REF_MIME, RefLink, useMake, useRefs, type RefInfo } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { readLibraryItemDrag, LIBRARY_ITEM_MIME } from '../lib/library-drag.ts';
import { MOD, relTime } from '../lib/meta.ts';
import type { useFoldable } from '../lib/panel.ts';
import { openKindEditor, openPalette } from '../lib/store.ts';
import { setTheme, useTheme, type Theme } from '../lib/theme.ts';
import { Menu, RightClick, type MenuEntry } from '../ui/menus.tsx';
import { useNewMenu, useRefMenu } from '../ui/refmenu.tsx';
import { Face, IconButton } from '../ui/ui.tsx';

// ------------------------------------------------------------ rows

interface RowProps {
  info: RefInfo;
  /** One of the things of a kind, under it. */
  kid?: boolean;
  /** Nothing is going on with it: parked, done. */
  dim?: boolean;
  /** Its icon as it is, without a tile: Cabinet's own places. */
  plain?: boolean;
  count?: number;
  /** It opens to show what is in it. */
  open?: boolean;
  onOpen?: () => void;
  add?: { label: string; run: () => void };
  more?: MenuEntry[];
}

function Row({ info, kid, dim, plain, count, open, onOpen, add, more }: RowProps) {
  const menu = useRefMenu()(info, { more });
  const Icon = iconOf(info.icon);
  return (
    <RightClick entries={menu}>
      <div className="sh-row" data-kid={kid || undefined} data-dim={dim || undefined} data-ref={info.ref}>
        {onOpen && (
          <button type="button" className="sh-twist" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} ${info.title}`} onClick={onOpen}>
            <ChevronRight aria-hidden />
          </button>
        )}
        <RefLink to={info.ref} item={info.item} title={info.title}>
          {plain ? <Icon strokeWidth={1.8} aria-hidden /> : <Face info={info} size={kid ? 'xs' : 'sm'} />}
          <span className="sh-name">{info.title}</span>
          {!!count && (
            <span className="sh-count" data-testid={`count-${info.ref}`}>
              {count}
            </span>
          )}
        </RefLink>
        {!plain && (
          <span className="sh-acts">
            <Menu entries={menu} align="start">
              <button type="button" aria-label={`More for ${info.title}`}>
                <Ellipsis aria-hidden />
              </button>
            </Menu>
            {add && (
              <button type="button" aria-label={add.label} title={add.label} onClick={add.run}>
                <Plus aria-hidden />
              </button>
            )}
          </span>
        )}
      </div>
    </RightClick>
  );
}

// ------------------------------------------------------------ pinned

/** The ref being dragged, when something lands. Items dragged from older lists only say their id. */
function dropped(e: DragEvent): Ref | null {
  const ref = e.dataTransfer.getData(REF_MIME);
  if (ref) return ref;
  const item = readLibraryItemDrag(e.dataTransfer);
  return item && `item:${item.id}`;
}
const takes = (e: DragEvent) => e.dataTransfer.types.includes(REF_MIME) || e.dataTransfer.types.includes(LIBRARY_ITEM_MIME);

function Pinned() {
  const { pins: all, place } = usePins();
  const info = useRefs(all);
  // What was deleted somewhere else is still in the file.
  const pins = all.filter((ref) => !info(ref).missing);
  /** Where it would go: before this pin, or `end`. */
  const [at, setAt] = useState<Ref | 'end' | null>(null);
  const over = (e: DragEvent, ref?: Ref) => {
    if (!takes(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!ref) return setAt('end');
    const box = e.currentTarget.getBoundingClientRect();
    const next = pins[pins.indexOf(ref) + 1] ?? 'end';
    setAt(e.clientY < box.top + box.height / 2 ? ref : next);
  };
  return (
    <section
      className="sh-pins"
      aria-label="Pinned"
      data-testid="pins"
      data-over={at === 'end' || undefined}
      onDragOver={(e) => over(e)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setAt(null)}
      onDrop={(e) => {
        const ref = dropped(e);
        setAt(null);
        if (!ref) return;
        e.preventDefault();
        e.stopPropagation();
        place(ref, at && at !== 'end' ? at : undefined);
      }}
    >
      <h2 className="sh-sec">Pinned</h2>
      {pins.map((ref) => (
        <div key={ref} data-before={at === ref || undefined} onDragOver={(e) => over(e, ref)}>
          <Row info={info(ref)} />
        </div>
      ))}
      {!pins.length && <p className="sh-hint">Drag anything here</p>}
    </section>
  );
}

// ------------------------------------------------------------ kinds

const OPEN = 'cabinet.sidebar.kinds';
function useOpenKinds() {
  const [open, setOpen] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(OPEN) ?? '["project"]') as string[];
    } catch {
      return ['project'];
    }
  });
  return {
    isOpen: (id: string) => open.includes(id),
    toggle: (id: string) => {
      const next = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
      setOpen(next);
      try {
        localStorage.setItem(OPEN, JSON.stringify(next));
      } catch {
        /* fine for this visit */
      }
    },
  };
}

/** How many show before "3 more", and at most after it: the rest is on the kind's own page. */
const CAP = 8;
const MOST = 40;
/** `all` is the page that has every one of them. */
function Capped({ rows, all }: { rows: ReactNode[]; all: Ref }) {
  const [more, setMore] = useState(false);
  // One more line would take the room of the button.
  if (rows.length <= CAP + 1) return rows;
  return (
    <>
      {rows.slice(0, more ? MOST : CAP)}
      {more && rows.length > MOST && (
        <RefLink to={all} className="sh-more" draggable={false}>
          See all {rows.length}
        </RefLink>
      )}
      <button type="button" className="sh-more" aria-expanded={more} onClick={() => setMore(!more)}>
        {more ? 'Show fewer' : `${rows.length - CAP} more`}
      </button>
    </>
  );
}

function KindItems({ kind }: { kind: Kind }) {
  const items = useOfKind(kind.id);
  const { kinds } = useKindsView();
  const now = useToday();
  const days = useRefs(kind.id === DAY_KIND ? [0, 1, 2, 3].map((n) => `day:${addDays(now, -n)}`) : []);
  if (kind.id === DAY_KIND) return [0, 1, 2, 3].map((n) => <Row key={n} kid info={days(`day:${addDays(now, -n)}`)} />);
  const resting = (i: { fields?: Record<string, unknown> }) => !!kind.groupBy && isResting(i.fields?.[kind.groupBy] as string);
  // What is going on first, in the order of the stages; what rests is last.
  const stages = kind.fields.find((f) => f.id === kind.groupBy)?.options?.map((o) => o.name) ?? [];
  const rank = (i: { fields?: Record<string, unknown> }) => {
    const at = kind.groupBy ? stages.indexOf(String(i.fields?.[kind.groupBy] ?? '')) : -1;
    return (resting(i) ? 100 : 0) + (at < 0 ? stages.length : at);
  };
  const list = [...(items ?? [])].sort((a, b) => rank(a) - rank(b));
  return <Capped all={`kind:${kind.id}`} rows={list.map((i) => <Row key={i.id} kid dim={resting(i)} info={itemInfo(i, kinds)} />)} />;
}

function CanvasItems() {
  const canvases = byRecent(useQuery(canvasesQuery).data ?? []);
  return <Capped all="canvases" rows={canvases.map((c) => <Row key={c.slug} kid info={{ ref: `canvas:${c.slug}`, title: c.name, icon: 'frame', color: 'teal' }} />)} />;
}

function Kinds() {
  const { kinds, counts } = useKindsView();
  const canvases = useQuery(canvasesQuery).data;
  const { isOpen, toggle } = useOpenKinds();
  const make = useMake();
  const row = (k: Kind) => (
    <div key={k.id}>
      <Row
        info={{ ref: `kind:${k.id}`, title: k.plural, icon: k.icon, color: k.color, kind: k }}
        count={k.id === DAY_KIND ? undefined : counts[k.id]}
        open={isOpen(k.id)}
        onOpen={() => toggle(k.id)}
        add={{ label: `New ${k.name.toLowerCase()}`, run: () => void make(k.id) }}
        more={[{ label: 'Edit this kind', icon: SlidersHorizontal, run: () => openKindEditor(k.id) }]}
      />
      {isOpen(k.id) && <KindItems kind={k} />}
    </div>
  );
  // Canvases go with the kinds, before the daily notes.
  const at = kinds.at(-1)?.id === DAY_KIND ? kinds.length - 1 : kinds.length;
  return (
    <section aria-label="Kinds" data-testid="kinds">
      <h2 className="sh-sec">
        Kinds
        <button type="button" aria-label="New kind" title="New kind" onClick={() => openKindEditor('new')}>
          <Plus aria-hidden />
        </button>
      </h2>
      {kinds.slice(0, at).map(row)}
      <div>
        <Row
          info={{ ref: 'canvases', title: 'Canvases', icon: 'frame', color: 'teal' }}
          count={canvases?.length}
          open={isOpen('canvas')}
          onOpen={() => toggle('canvas')}
          add={{ label: 'New canvas', run: () => void make('canvas') }}
        />
        {isOpen('canvas') && <CanvasItems />}
      </div>
      {kinds.slice(at).map(row)}
    </section>
  );
}

// ------------------------------------------------------------ the whole of it

const PLACES: Ref[] = ['home', 'today', 'tasks', 'inbox', 'library', 'folders'];

function Places() {
  const info = useRefs(PLACES);
  const inbox = useQuery({ ...todayQuery, staleTime: 10_000, select: (d) => d.inboxCount }).data;
  const open = useQuery({ ...tasksQuery, select: (l) => l.filter((t) => !t.done).length }).data;
  const counts: Record<Ref, number | undefined> = { inbox, tasks: open };
  return (
    <nav aria-label="Main">
      {PLACES.filter((p) => p !== 'inbox' || !!inbox).map((p) => (
        <Row key={p} plain info={info(p)} count={counts[p]} />
      ))}
    </nav>
  );
}

function FoundBell() {
  const [open, setOpen] = useState(false);
  const n = useFinds().length;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton icon={Bell} label={n ? `Found overnight, ${n} new` : 'Found overnight'} title="Found overnight">
          {n > 0 && <i className="sh-dot" />}
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="ui-pop sh-found" align="start" sideOffset={5} collisionPadding={8} aria-label="Found overnight">
          <FoundList onGo={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const LOOKS: Array<{ theme: Theme; label: string; icon: typeof Sun }> = [
  { theme: 'light', label: 'Light', icon: Sun },
  { theme: 'dark', label: 'Dark', icon: Moon },
  { theme: 'system', label: 'Like this computer', icon: Monitor },
  { theme: 'catalogue', label: 'Card catalogue', icon: SwatchBook },
];

function LookButton() {
  const theme = useTheme();
  return (
    <Menu entries={[{ head: 'Look' }, ...LOOKS.map((l) => ({ label: l.label, icon: theme === l.theme ? Check : l.icon, run: () => setTheme(l.theme) }))]}>
      <IconButton icon={LOOKS.find((l) => l.theme === theme)?.icon ?? Sun} label="Look" />
    </Menu>
  );
}

function ServerStatus() {
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ ok: boolean }>('/api/health'), refetchInterval: 30_000, refetchOnWindowFocus: true, retry: 0 });
  const last = useQuery({ ...todayQuery, staleTime: 10_000, select: (d) => d.lastCapture }).data;
  const online = health.isError ? false : health.data?.ok ? true : null;
  const text = `Home server ${online === null ? 'checking' : online ? 'online' : 'offline'}`;
  return (
    <span className="sh-status" data-testid="server-status" data-state={online === null ? 'unknown' : online ? 'online' : 'offline'} title={`${text}\n${last ? `Last capture ${relTime(last)}` : 'No captures yet'}`}>
      <i aria-hidden />
      <span>{online === false ? 'Offline' : text}</span>
    </span>
  );
}

export const SIDEBAR = { key: 'cabinet.sidebar.width', openKey: 'cabinet.sidebar.open', initial: 226, min: 190, max: 340, folded: 0 };

/** New, search, the places, what is pinned and the kinds. On phones it is a drawer behind "More". */
export function Sidebar({ panel, fold, onHide }: { panel: RefObject<HTMLElement | null>; fold: ReturnType<typeof useFoldable>; onHide: () => void }) {
  const news = useNewMenu();
  return (
    <aside ref={panel} className="sh-side" data-testid="sidebar" aria-label="Sidebar">
      <div className="sh-side-top" data-drag-window>
        <RefLink to="home" className="sh-space" draggable={false}>
          Cabinet
        </RefLink>
        <FoundBell />
        {/* The mouse-down is stopped so the cursor stays where you are writing. */}
        <IconButton icon={PanelLeft} label="Hide sidebar" title={`Hide sidebar (${MOD} \\)`} onMouseDown={(e) => e.preventDefault()} onClick={onHide} />
      </div>
      <div className="sh-new">
        <Menu entries={news}>
          <button type="button" className="sh-new-button" data-testid="new">
            <Plus aria-hidden />
            New
          </button>
        </Menu>
        <button type="button" className="sh-new-button" data-square onClick={() => openPalette()} data-testid="sidebar-search" aria-label="Search" title={`Search (${MOD} K)`}>
          <Search aria-hidden />
        </button>
      </div>
      <div className="sh-side-body">
        <Places />
        <Pinned />
        <Kinds />
      </div>
      <div className="sh-foot">
        <RefLink to="settings" className="ui-icon" aria-label="Settings" title="Settings" draggable={false}>
          <Settings strokeWidth={1.8} aria-hidden />
        </RefLink>
        <RefLink to="profile" className="ui-icon" aria-label="Profile" title="Profile" draggable={false}>
          <UserRound strokeWidth={1.8} aria-hidden />
        </RefLink>
        <LookButton />
        <ServerStatus />
      </div>
      <ResizeEdge panel={panel} side="left" label="Resize sidebar" width={fold.width} min={SIDEBAR.folded} max={SIDEBAR.max} onResize={fold.resize} onReset={fold.reset} onFold={onHide} testId="sidebar-resize" />
    </aside>
  );
}
