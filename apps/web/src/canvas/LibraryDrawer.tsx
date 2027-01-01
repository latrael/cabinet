// The library drawer (#36): lists the library so items can be dragged onto the canvas, or clicked
// to land at the centre of what is visible. 330px on the right, over the canvas; a bottom sheet
// with tap-to-add on a narrow page.
//
// The drag payload is the shared one from lib/library-drag.ts. The drawer listens for drops on
// the canvas viewport itself, draws the dashed drop preview there, and commits the new cards
// through the store as one undoable step.

import { useEffect, useId, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Search, X } from 'lucide-react';
import { parseRef } from '@cabinet/core/layout';
import type { CanvasFileNode } from '@cabinet/core/canvas';
import { SOURCE_KINDS, type ItemType } from '@cabinet/core/types';
import { api, type ItemSummary } from '../lib/api.ts';
import { revealBox, screenToWorld, worldToScreen } from '../lib/camera.ts';
import { onLibraryEvent } from '../lib/events.ts';
import { toast } from '../lib/store.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, REF_MIME } from '../lib/go.tsx';
import { acceptLibraryItemDrag, readLibraryItemDrag, writeLibraryItemDrag } from '../lib/library-drag.ts';
import { shortDate } from '../lib/meta.ts';
import { Face, IconButton } from '../ui/ui.tsx';
import { itemRef, type DrawerProps } from './CanvasEditor.tsx';
import { cards } from './commands.ts';
import { addNodes, nodeBox, updateNodes } from './doc-ops.ts';
import { center, unionBoxes, type Box, type Point } from './geometry.ts';
import { cardSource, newCardSize } from './kinds.ts';
import { planPlacement, type PlaceEntry } from './library-place.ts';
import { useNarrow } from './narrow.ts';
import { NodeView } from './NodeView.tsx';
import './library-drawer.css';

const PAGE = 40;
const EXCLUDED: ReadonlySet<ItemType> = new Set(['project', 'collection']);
const ADDABLE: ItemType[] = ['note', ...SOURCE_KINDS];

type Chip = 'all' | 'inbox' | 'notes' | 'sources';
const CHIPS: Array<{ id: Chip; label: string }> = [
  { id: 'all', label: 'Everything' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'notes', label: 'Notes' },
  { id: 'sources', label: 'Sources' },
];

/** The `/api/items` page for a chip: newest first, projects, collections, memories and archived items left out. */
function listUrl(chip: Chip, offset: number) {
  const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset), sort: 'created', order: 'desc', status: chip === 'inbox' ? 'inbox' : 'library,inbox' });
  if (chip === 'notes') p.set('type', 'note');
  else if (chip === 'sources') p.set('type', SOURCE_KINDS.join(','));
  else p.set('exclude', [...EXCLUDED].join(','));
  return `/api/items?${p}`;
}

/** The filter goes through `/api/suggest`, like the project Board's picker: best matches first, 40 at a time. */
function suggestUrl(chip: Chip, q: string, offset: number) {
  const types = chip === 'notes' ? ['note'] : chip === 'sources' ? SOURCE_KINDS : ADDABLE;
  return `/api/suggest?${new URLSearchParams({ q, limit: String(PAGE), offset: String(offset), type: types.join(',') })}`;
}

const addable = (item: ItemSummary, chip: Chip) => !EXCLUDED.has(item.type) && item.status !== 'archived' && (chip !== 'inbox' || item.status === 'inbox');

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Take a drag of a library item, or of anything else in the app that has a ref. */
function acceptDrag(e: DragEvent): boolean {
  if (acceptLibraryItemDrag(e)) return true;
  if (!e.dataTransfer?.types.includes(REF_MIME)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  return true;
}

/** The item that was dragged: its id, or for a day the name of its note. */
function draggedItem(data: DataTransfer): string | null {
  const item = readLibraryItemDrag(data);
  if (item) return item.id;
  const ref = parseRef(data.getData(REF_MIME));
  return ref?.type === 'item' || ref?.type === 'day' ? ref.value : null;
}

interface Preview {
  /** New cards, in world coordinates. */
  boxes: Box[];
  /** The group they will join (its frame after growing). */
  group: { box: Box; label: string } | null;
  /** Everything dragged is already on the canvas (no Alt): nothing would be added. */
  existing: boolean;
  /** Pointer, in world coordinates (for the label when there are no boxes). */
  at: Point;
}

/** `slots.drawer` for the canvas editor. */
export function libraryDrawer(props: DrawerProps) {
  return <LibraryDrawer {...props} />;
}

export function LibraryDrawer({ open, close, store, placed, registerItems, clientToWorld, viewport, camera, setCamera, announce }: DrawerProps) {
  const qc = useQueryClient();
  const uid = useId();
  const kinds = useKinds();
  const drawerRef = useRef<HTMLElement>(null);
  const phone = useNarrow(drawerRef);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState('');
  const [chip, setChip] = useState<Chip>('all');
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [ghost, setGhost] = useState<ItemSummary[] | null>(null);
  const [dragging, setDragging] = useState<ReadonlySet<string> | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sheetDrag, setSheetDrag] = useState<number | null>(null);
  const q = useDebounced(filter.trim(), 200);

  // ------------------------------------------------------------ data
  const list = useInfiniteQuery({
    queryKey: ['items', 'canvas-library', chip, q],
    enabled: open,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (q) {
        const r = await api<{ items: ItemSummary[]; more?: boolean }>(suggestUrl(chip, q, pageParam));
        return { items: r.items, next: r.more ? pageParam + r.items.length : undefined };
      }
      const r = await api<{ items: ItemSummary[]; total: number }>(listUrl(chip, pageParam));
      const next = pageParam + r.items.length;
      return { items: r.items, next: r.items.length && next < r.total ? next : undefined };
    },
    getNextPageParam: (last) => last.next,
    placeholderData: keepPreviousData,
  });
  const inbox = useQuery({
    queryKey: ['items', 'canvas-library', 'inbox-count'],
    enabled: open,
    queryFn: async () => (await api<{ total: number }>(`/api/items?status=inbox&exclude=${[...EXCLUDED].join(',')}&limit=0`)).total,
  });

  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (list.data?.pages ?? []).flatMap((p) => p.items).filter((i) => addable(i, chip) && !seen.has(i.id) && !!seen.add(i.id));
  }, [chip, list.data]);
  // Every item seen this session, so a multi-selection survives a change of filter.
  const known = useRef(new Map<string, ItemSummary>());
  for (const r of rows) known.current.set(r.id, r);
  const rowsFor = (ids: Iterable<string>) => [...ids].flatMap((id) => known.current.get(id) ?? []);

  // New, changed and deleted items show up while the drawer is open.
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLibraryEvent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: ['items', 'canvas-library'] }), 300);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [open, qc]);

  // Infinite scroll: the next 40 load as the end of the list comes into view.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!open || !el || !hasNextPage) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
    }, { root: listRef.current, rootMargin: '240px' });
    io.observe(el);
    return () => io.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, open, rows.length]);

  // ------------------------------------------------------------ the visible part of the canvas
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  /** Size of the canvas not covered by the drawer (or the sheet), from the viewport's top left. */
  const visibleArea = () => {
    const vp = viewport.current;
    const d = drawerRef.current;
    const w = vp?.clientWidth ?? 0;
    const h = vp?.clientHeight ?? 0;
    if (!open || !d) return { w, h };
    return phone ? { w, h: Math.max(120, Math.min(h, d.offsetTop)) } : { w: Math.max(160, Math.min(w, d.offsetLeft)), h };
  };
  const visibleCentre = (): Point => {
    const { w, h } = visibleArea();
    return screenToWorld(cameraRef.current, [w / 2, h / 2]);
  };
  const revealWorld = (box: Box) => {
    const { w, h } = visibleArea();
    setCamera(revealBox(cameraRef.current, box, w, h, 32));
  };
  const centreOn = (box: Box) => {
    const { w, h } = visibleArea();
    const c = cameraRef.current;
    setCamera({ ...c, x: Math.round(w / 2 - (box.x + box.width / 2) * c.scale), y: Math.round(h / 2 - (box.y + box.height / 2) * c.scale) });
  };

  // ------------------------------------------------------------ adding
  /** Centre and select the cards already showing these items (the nearest copy of each). */
  const showExisting = (items: ItemSummary[]) => {
    const [cx, cy] = visibleCentre();
    const ids: string[] = [];
    for (const item of items) {
      let best: { id: string; d: number } | null = null;
      for (const n of store.doc.nodes) {
        if ((n as CanvasFileNode).file !== item.path || n.type !== 'file') continue;
        const [nx, ny] = center(nodeBox(n));
        const d = Math.hypot(nx - cx, ny - cy);
        if (!best || d < best.d) best = { id: n.id, d };
      }
      if (best) ids.push(best.id);
    }
    if (!ids.length) return;
    store.select(ids);
    const box = unionBoxes(store.selectedNodes().map(nodeBox));
    if (box) centreOn(box);
    announce(items.length === 1 ? `${items[0].title} is already on the canvas. Showing it. Hold Alt to add a copy.` : `Showing ${cards(ids.length)} already on the canvas.`);
  };

  /**
   * Add cards for `items`: at a drop point (`at`) or the visible centre. Items already on the
   * canvas are shown instead of added, unless `duplicate` (Alt).
   */
  const entry = (item: ItemSummary): PlaceEntry => ({ path: item.path, type: item.type, size: newCardSize(item, kinds) });
  const add = (items: ItemSummary[], opts: { at?: Point; duplicate: boolean }) => {
    const fresh = opts.duplicate ? items : items.filter((i) => !placed.has(i.path));
    const existing = opts.duplicate ? [] : items.filter((i) => placed.has(i.path));
    setSelected(new Set());
    if (!fresh.length) {
      showExisting(existing);
      return;
    }
    const plan = planPlacement(store.doc, fresh.map(entry), { at: opts.at, centre: visibleCentre() });
    if (!plan) return;
    registerItems(fresh);
    const { group } = plan;
    store.commit(
      fresh.length === 1 ? 'Add card' : `Add ${cards(fresh.length)}`,
      (d) => addNodes(group?.frame ? updateNodes(d, { [group.id]: { ...group.frame } }) : d, plan.nodes),
      { select: plan.nodes.map((n) => n.id) },
    );
    if (!opts.at) revealWorld(plan.box);
    const what = fresh.length === 1 ? fresh[0].title : cards(fresh.length);
    const skipped = existing.length ? ` ${cards(existing.length)} already on the canvas ${existing.length === 1 ? 'was' : 'were'} skipped.` : '';
    announce(`Added ${what} to the canvas${group ? ` inside ${group.label}` : ''}.${skipped}`);
  };

  // ------------------------------------------------------------ drag and drop onto the canvas
  const dragRef = useRef<{ items: ItemSummary[]; alt: boolean } | null>(null);
  const previewKey = useRef('');

  const updatePreview = (clientX: number, clientY: number, alt: boolean) => {
    const d = dragRef.current;
    const at = clientToWorld(clientX, clientY);
    // Dragged from elsewhere in the app, what it is isn't known before it is dropped: one plain card.
    const entries: PlaceEntry[] = d ? (alt ? d.items : d.items.filter((i) => !placed.has(i.path))).map(entry) : [{ path: '', type: 'note' }];
    const plan = entries.length ? planPlacement(store.doc, entries, { at, centre: at }, () => '') : null;
    const groupNode = plan?.group ? store.doc.nodes.find((n) => n.id === plan.group!.id) : undefined;
    const next: Preview = {
      boxes: plan ? plan.nodes.map(nodeBox) : [],
      group: plan?.group && groupNode ? { box: plan.group.frame ?? nodeBox(groupNode), label: plan.group.label } : null,
      existing: !plan,
      at: plan ? at : [Math.round(at[0]), Math.round(at[1])],
    };
    const key = JSON.stringify(next);
    if (key === previewKey.current) return;
    previewKey.current = key;
    setPreview(next);
  };

  const endDrag = () => {
    dragRef.current = null;
    previewKey.current = '';
    setDragging(null);
    setPreview(null);
  };

  const live = useRef({ add, updatePreview, endDrag, clientToWorld });
  live.current = { add, updatePreview, endDrag, clientToWorld };

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const over = (e: DragEvent) => {
      if (!acceptDrag(e)) return;
      live.current.updatePreview(e.clientX, e.clientY, e.altKey || !!dragRef.current?.alt);
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
      previewKey.current = '';
      setPreview(null);
    };
    const drop = (e: DragEvent) => {
      if (!acceptDrag(e)) return;
      e.stopPropagation(); // not the app's file and link drop
      const at = live.current.clientToWorld(e.clientX, e.clientY);
      const d = dragRef.current;
      const alt = e.altKey || !!d?.alt;
      live.current.endDrag();
      if (d) return live.current.add(d.items, { at, duplicate: alt });
      // Dragged from somewhere else in the app (the sidebar, a list, the search): look the item up first.
      const id = e.dataTransfer && draggedItem(e.dataTransfer);
      if (!id) return void toast('Only things in your library can go on a canvas');
      void api<{ item: ItemSummary | null }>(`/api/resolve?ref=${encodeURIComponent(id)}`)
        .then(({ item }) => (item ? live.current.add([item], { at, duplicate: alt }) : toast('There is nothing to put on the canvas yet')))
        .catch(() => toast('Couldn’t add that to the canvas', { tone: 'error' }));
    };
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
    };
  }, [viewport]);

  /** Rows a drag or click acts on: the whole multi-selection when the row is part of it. */
  const targetsFor = (row: ItemSummary) => (selected.has(row.id) && selected.size > 1 ? [row, ...rowsFor(selected).filter((r) => r.id !== row.id)] : [row]);

  const ghostScale = Math.min(1, Math.max(0.4, camera.scale));
  const onRowDragStart = (row: ItemSummary, e: ReactDragEvent<HTMLElement>) => {
    const items = targetsFor(row);
    writeLibraryItemDrag(e.dataTransfer, row);
    dragRef.current = { items, alt: e.altKey };
    setDragging(new Set(items.map((i) => i.id)));
    setActive(row.id);
    // A miniature of the real card as the drag image, held at its centre (where it will land).
    const g = ghostRef.current;
    if (g && g.dataset.item === row.id) {
      try {
        e.dataTransfer.setDragImage(g, g.offsetWidth / 2, g.offsetHeight / 2);
      } catch {
        // The browser's default drag image.
      }
    }
  };

  // ------------------------------------------------------------ selection, keyboard, focus
  const toggle = (id: string, on?: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  const onRowClick = (row: ItemSummary, e: ReactMouseEvent) => {
    setActive(row.id);
    if (e.shiftKey || e.metaKey || e.ctrlKey) return toggle(row.id);
    add(targetsFor(row), { duplicate: e.altKey });
  };

  const activeIndex = rows.findIndex((r) => r.id === active);
  const activeRow = activeIndex >= 0 ? rows[activeIndex] : null;
  const move = (to: number, extend: boolean) => {
    if (!rows.length) return;
    const i = Math.max(0, Math.min(rows.length - 1, to));
    if (extend) {
      if (activeRow) toggle(activeRow.id, true);
      toggle(rows[i].id, true);
    }
    setActive(rows[i].id);
    if (i >= rows.length - 3 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  };

  const onListKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    const inInput = e.currentTarget === inputRef.current;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        return move(activeIndex < 0 ? 0 : activeIndex + 1, e.shiftKey);
      case 'ArrowUp':
        e.preventDefault();
        return move(activeIndex < 0 ? 0 : activeIndex - 1, e.shiftKey);
      case 'Home':
      case 'End':
        if (inInput) return;
        e.preventDefault();
        return move(e.key === 'Home' ? 0 : rows.length - 1, false);
      case 'Enter':
        if (!activeRow) return;
        e.preventDefault();
        if (e.shiftKey) return toggle(activeRow.id);
        return add(targetsFor(activeRow), { duplicate: e.altKey });
      case ' ':
        if (inInput || !activeRow) return;
        e.preventDefault();
        return toggle(activeRow.id);
    }
  };

  // Keys inside the drawer never reach the canvas shortcuts (Delete, arrows, tool letters),
  // except L, which closes it; ⌘ shortcuts (search, undo, zoom) still work.
  const onDrawerKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    const typing = e.target instanceof HTMLInputElement;
    if (!typing && e.key.toLowerCase() === 'l' && !e.altKey && !e.shiftKey) return;
    e.stopPropagation();
  };

  // Esc closes the drawer from the canvas too, once there is nothing else for Esc to do there.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const drawer = drawerRef.current;
      const root = drawer?.closest<HTMLElement>('.cv-root');
      const t = e.target instanceof Element ? e.target : null;
      if (!drawer || !root || (t && drawer.contains(t))) return;
      if (t && t !== document.body && !root.contains(t)) return;
      if (t?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      if (root.dataset.gesture || (root.dataset.tool && root.dataset.tool !== 'select') || store.selection.size || store.edgeSelection.size) return;
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, open, store]);

  // Focus moves into the drawer when it opens and back to its button when it closes.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const drawer = drawerRef.current;
    if (open) {
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    setSelected(new Set());
    endDrag();
    const focus = document.activeElement;
    if (!focus || focus === document.body || drawer?.contains(focus)) drawer?.closest('.cv-root')?.querySelector<HTMLElement>('[data-tool="library"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!active) return;
    document.getElementById(`${uid}-o-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, uid]);

  // ------------------------------------------------------------ phone sheet: drag the handle down to close
  const sheetStart = useRef<{ y: number; id: number } | null>(null);
  const onHandleDown = (e: ReactPointerEvent<HTMLElement>) => {
    sheetStart.current = { y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setSheetDrag(0);
  };
  const onHandleMove = (e: ReactPointerEvent<HTMLElement>) => {
    const s = sheetStart.current;
    if (s?.id === e.pointerId) setSheetDrag(Math.max(0, e.clientY - s.y));
  };
  const onHandleUp = (e: ReactPointerEvent<HTMLElement>) => {
    const s = sheetStart.current;
    if (s?.id !== e.pointerId) return;
    sheetStart.current = null;
    const dy = e.clientY - s.y;
    setSheetDrag(null);
    if (dy > 90) close();
  };

  // ------------------------------------------------------------ render
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const showSkeleton = list.isPending && !list.data;
  const failed = list.isError && !list.data;
  const empty = !showSkeleton && !failed && !list.isPlaceholderData && rows.length === 0;
  const toScreen = (b: Box): Box => {
    const [x, y] = worldToScreen(camera, [b.x, b.y]);
    return { x, y, width: b.width * camera.scale, height: b.height * camera.scale };
  };
  const previewUnion = preview ? unionBoxes(preview.boxes) : null;
  const labelAt = previewUnion ? toScreen(previewUnion) : preview ? toScreen({ x: preview.at[0], y: preview.at[1], width: 0, height: 0 }) : null;

  return (
    <>
      {preview && labelAt && (
        <div className="cv-drop-layer" aria-hidden data-testid="canvas-drop-preview">
          {preview.group && <div className="cv-drop-group" style={boxStyle(toScreen(preview.group.box), 14 * camera.scale)} />}
          {preview.boxes.map((b, i) => (
            <div key={i} className="cv-drop-box" style={boxStyle(toScreen(b), 10 * camera.scale)} />
          ))}
          <div className="cv-drop-label" data-existing={preview.existing || undefined} style={{ left: labelAt.x, top: labelAt.y + labelAt.height + 8 }}>
            {preview.existing ? 'Already on the canvas. Hold Alt to add a copy.' : preview.group ? `Release to place in ${preview.group.label}` : 'Release to place here'}
          </div>
        </div>
      )}

      <aside
        ref={drawerRef}
        className="cv-drawer"
        data-open={open || undefined}
        data-sheet-drag={sheetDrag !== null || undefined}
        style={sheetDrag ? { transform: `translateY(${sheetDrag}px)` } : undefined}
        aria-label="Library"
        aria-hidden={!open}
        inert={!open}
        data-canvas-control
        data-testid="canvas-library-drawer"
        onKeyDown={onDrawerKey}
      >
        <div className="cv-lib-handle" aria-hidden onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
          <span />
        </div>
        <header className="cv-lib-head">
          <h2 className="cv-lib-title">Library</h2>
          <IconButton icon={X} label="Close library" title="Close (Esc)" onClick={close} />
        </header>
        <label className="cv-lib-filter">
          <Search strokeWidth={1.8} aria-hidden />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            placeholder="Filter library"
            aria-label="Filter library"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeRow ? `${uid}-o-${activeRow.id}` : undefined}
            aria-describedby={hintId}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setActive(null);
            }}
            onKeyDown={onListKey}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="cv-lib-chips" role="group" aria-label="Show">
          {CHIPS.map((c) => (
            <button
              key={c.id}
              type="button"
              className="cv-lib-chip"
              aria-pressed={chip === c.id}
              onClick={() => {
                setChip(c.id);
                setActive(null);
              }}
            >
              {c.label}
              {c.id === 'inbox' && !!inbox.data && <span className="cv-lib-count">{inbox.data}</span>}
            </button>
          ))}
        </div>
        <p id={hintId} className="cv-lib-hint">
          {phone ? 'Tap an item to add it at the centre.' : 'Drag onto the canvas, or click to add at the centre.'}
        </p>

        <div ref={listRef} className="cv-lib-scroll" data-wheel-scroll>
          <div
            id={listId}
            role="listbox"
            aria-label="Library items"
            aria-multiselectable="true"
            // Busy from the keystroke until the filtered rows arrive: the filter waits 200ms and the old
            // rows stay on screen meanwhile, so they are about to change.
            aria-busy={list.isFetching || filter.trim() !== q || undefined}
            aria-activedescendant={activeRow ? `${uid}-o-${activeRow.id}` : undefined}
            tabIndex={rows.length ? 0 : -1}
            className="cv-lib-list"
            onKeyDown={onListKey}
            onFocus={(e) => {
              if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible') && !activeRow && rows.length) setActive(rows[0].id);
            }}
          >
            {rows.map((row) => {
              const onCanvas = placed.has(row.path);
              const info = itemInfo(row, kinds);
              const source = cardSource(row);
              return (
                <div
                  key={row.id}
                  id={`${uid}-o-${row.id}`}
                  role="option"
                  aria-selected={selected.has(row.id)}
                  aria-label={onCanvas ? `Show ${row.title} on the canvas` : `Add ${row.title}`}
                  aria-describedby={`${uid}-m-${row.id}`}
                  className="cv-lib-row"
                  data-active={row.id === active || undefined}
                  data-placed={onCanvas || undefined}
                  data-dragging={dragging?.has(row.id) || undefined}
                  data-item={row.id}
                  draggable={!phone}
                  onPointerEnter={() => !phone && !dragRef.current && setGhost([row])}
                  onPointerDown={(e) => {
                    // Focus the list first without scrolling: the browser's own focus on press
                    // would scroll the list to its top and the click would land on another row.
                    if (document.activeElement !== e.currentTarget.parentElement) (e.currentTarget.parentElement as HTMLElement | null)?.focus({ preventScroll: true });
                    if (phone || e.button !== 0) return;
                    flushSync(() => setGhost(targetsFor(row)));
                  }}
                  onDragStart={(e) => onRowDragStart(row, e)}
                  onDragEnd={endDrag}
                  onClick={(e) => onRowClick(row, e)}
                >
                  <Face info={info} size="md" />
                  <span className="cv-lib-text">
                    <span className="cv-lib-name">{row.title}</span>
                    <span className="cv-lib-meta" id={`${uid}-m-${row.id}`}>
                      <span>{info.kind!.name}</span>
                      {source && <span className="cv-lib-source">{source}</span>}
                      {row.created && <span>{shortDate(row.created)}</span>}
                      {row.status === 'inbox' && <span>Inbox</span>}
                    </span>
                  </span>
                  {onCanvas && (
                    <span className="cv-lib-on">
                      <Check size={13} strokeWidth={2} aria-hidden /> On canvas
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {showSkeleton && <SkeletonRows n={7} label="Loading the library" />}
          {failed && (
            <div className="cv-lib-state" role="alert">
              <p>Could not load the library.</p>
              <button type="button" className="btn btn-sm" onClick={() => void list.refetch()}>
                Retry
              </button>
            </div>
          )}
          {empty && (
            <p className="cv-lib-state" role="status">
              No items to add.
            </p>
          )}
          {isFetchingNextPage && <SkeletonRows n={2} label="Loading more" />}
          {list.isFetchNextPageError && (
            <div className="cv-lib-state">
              <p>Could not load more.</p>
              <button type="button" className="btn btn-sm" onClick={() => void fetchNextPage()}>
                Retry
              </button>
            </div>
          )}
          <div ref={sentinelRef} className="cv-lib-sentinel" aria-hidden />
        </div>

        {ghost && <DragGhost ref={ghostRef} items={ghost} scale={ghostScale} />}
      </aside>
    </>
  );
}

function boxStyle(b: Box, radius: number) {
  return { left: b.x, top: b.y, width: b.width, height: b.height, borderRadius: radius };
}

function SkeletonRows({ n, label }: { n: number; label: string }) {
  return (
    <div className="cv-lib-skeleton" role="status" aria-label={label}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="cv-lib-skel-row" aria-hidden>
          <span className="cv-lib-skel-icon" />
          <span className="cv-lib-skel-lines">
            <span style={{ width: `${62 + ((i * 17) % 30)}%` }} />
            <span style={{ width: `${34 + ((i * 11) % 20)}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * The drag image: the real card component, off-screen, at the canvas zoom (within limits), so
 * it looks like what will land. Several items show a count.
 */
function DragGhost({ ref, items, scale }: { ref: Ref<HTMLDivElement>; items: ItemSummary[]; scale: number }) {
  const [first] = items;
  const size = newCardSize(first, useKinds());
  const node: CanvasFileNode = { id: `ghost-${first.id}`, type: 'file', file: first.path, x: 0, y: 0, ...size };
  return (
    <div ref={ref} className="cv-lib-ghost" data-item={first.id} data-many={items.length > 1 || undefined} aria-hidden inert style={{ width: size.width * scale + 12, height: size.height * scale + 12 }}>
      <div className="cv-lib-ghost-card" style={{ width: size.width, height: size.height, zoom: scale }}>
        <NodeView node={node} item={itemRef(first)} selected={false} moving={false} describedBy="" />
      </div>
      {items.length > 1 && <span className="cv-lib-ghost-count">{items.length}</span>}
    </div>
  );
}
