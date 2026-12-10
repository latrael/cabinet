import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { PanelRight } from 'lucide-react';
import { isKnownCanvasNode, type CanvasDetail, type CanvasFileRef, type CanvasItemRef, type CanvasNode } from '@cabinet/core/canvas';
import type { Item } from '@cabinet/core/types';
import { getCanvas } from '../lib/api.ts';
import { localCameraStorage, unionBoxes, visibleWorld, worldToScreen, type Camera } from '../lib/camera.ts';
import { onCanvasEvent, onLibraryEvent } from '../lib/events.ts';
import { onCapturePlaced, openCanvasDialog, provideCapturePlacement, toast } from '../lib/store.ts';
import { useBoardCamera } from '../lib/useBoardCamera.ts';
import { ConflictDialog } from '../components/ConflictDialog.tsx';
import { useCanvasActions } from './actions.ts';
import { useCanvasAutosave } from './autosave.ts';
import { cards, createNode, placeItem, removeSelection, type CreateKind } from './commands.ts';
import { nodeBox } from './doc-ops.ts';
import { EdgeLayer } from './EdgeLayer.tsx';
import { EmptyHint } from './EmptyHint.tsx';
import { DOT_SPACING, grow, intersects, VIRTUALIZE_ABOVE, type Box, type Point } from './geometry.ts';
import { NameChip } from './NameChip.tsx';
import { NodeEventsContext, NodeView, type NodeEvents } from './NodeView.tsx';
import { isBackLayer, openTarget } from './nodes/index.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { SelectionOverlay } from './SelectionOverlay.tsx';
import type { SelectionAction, SelectionContext } from './selection-actions.tsx';
import { CanvasStore } from './store.ts';
import { Toolbar, type Tool, type ToolId } from './Toolbar.tsx';
import { Signal, useCanvas } from './useCanvas.ts';
import { useCanvasGestures } from './useCanvasGestures.ts';
import { useCanvasKeys } from './useCanvasKeys.ts';
import { ZoomControl } from './ZoomControl.tsx';
import './canvas.css';

/** Cameras live in localStorage per canvas slug, never in the `.canvas` file. */
const cameraStorage = localCameraStorage('cabinet.canvas.camera.');

/** Extension points for the card, arrow and library features. */
export interface CanvasEditorSlots {
  /** The library drawer (#36). Rendered inside the canvas area. */
  drawer?: (props: DrawerProps) => ReactNode;
  /** Extra toolbar buttons. */
  toolbarExtra?: ReactNode;
  /** Replace the selection bar's actions (default: SELECTION_ACTIONS). */
  selectionActions?: SelectionAction[];
  /** Screen-space decorations around the single selected node, e.g. connection dots (#35). */
  selectionDecorations?: (node: CanvasNode) => ReactNode;
}

/** A library item as the canvas needs it; the optional fields fill in the card before the next save. */
export type LibraryItemInput = Pick<Item, 'path' | 'type' | 'id' | 'title' | 'slug' | 'status' | 'updated' | 'why'> &
  Partial<Pick<CanvasItemRef, 'excerpt' | 'cover' | 'attachment' | 'url' | 'site'>>;

export interface DrawerProps {
  open: boolean;
  close: () => void;
  store: CanvasStore;
  /** Library paths already on the canvas (to dim them). */
  placed: ReadonlySet<string>;
  /** Add a library item as a card centred on `at` (world), or at the viewport centre. */
  addItem: (item: LibraryItemInput, at?: Point) => void;
  /** Make items known to the cards before adding file nodes for them through the store. */
  registerItems: (items: LibraryItemInput[]) => void;
  clientToWorld: (x: number, y: number) => Point;
  /** The canvas viewport: the drop target. */
  viewport: RefObject<HTMLDivElement | null>;
  camera: Camera;
  setCamera: (camera: Camera) => void;
  announce: (text: string) => void;
}

export function itemRef(item: LibraryItemInput): CanvasFileRef {
  const { path, id, slug, type, title, status, updated, why, excerpt, cover, attachment, url, site } = item;
  return { path, missing: false, id, slug, type, title, status, updated, why, excerpt, cover, attachment, url, site };
}

/** The library drawer stays open or closed for the browser session. */
const DRAWER_KEY = 'cabinet.canvas.libraryOpen';
function drawerRemembered() {
  try {
    return sessionStorage.getItem(DRAWER_KEY) === '1';
  } catch {
    return false;
  }
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function CanvasEditor({ detail, slots = {} }: { detail: CanvasDetail; slots?: CanvasEditorSlots }) {
  const slug = detail.slug;
  const navigate = useNavigate();
  const actions = useCanvasActions();
  const [store] = useState(() => new CanvasStore(detail.doc));
  const [drag] = useState(() => new Signal<Point>([0, 0]));
  const doc = useCanvas(store, (s) => s.doc);
  const selection = useCanvas(store, (s) => s.selection);
  const edgeSelection = useCanvas(store, (s) => s.edgeSelection);
  const [items, setItems] = useState<Record<string, CanvasFileRef>>(detail.items);
  const [name, setName] = useState(detail.name);
  const [tool, setTool] = useState<Tool>('select');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(drawerRemembered);
  const [moving, setMoving] = useState<ReadonlySet<string> | null>(null);
  const [resize, setResize] = useState<{ id: string; box: Box } | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [message, setMessage] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const root = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ client: Point; inside: boolean }>({ client: [0, 0], inside: false });
  const instructions = useId();

  const announce = useCallback((text: string) => {
    setMessage('');
    requestAnimationFrame(() => setMessage(text));
  }, []);

  const autosave = useCanvasAutosave({
    slug,
    name,
    store,
    initial: detail,
    onSaved: (res) => {
      setItems((prev) => ({ ...prev, ...res.items }));
      setName(res.name);
    },
    onReplaced: (fresh) => {
      setItems(fresh.items);
      setName(fresh.name);
    },
    onCopied: (copy) =>
      toast(`Saved your version as ${copy.name}`, { tone: 'ok', action: { label: 'Open', run: () => void navigate({ to: '/canvases/$slug', params: { slug: copy.slug } }) } }),
  });

  // ------------------------------------------------------------ nodes as drawn (with the live resize)
  const nodes = useMemo(() => {
    if (!resize) return doc.nodes;
    return doc.nodes.map((n) => (n.id === resize.id ? ({ ...n, ...resize.box } as CanvasNode) : n));
  }, [doc.nodes, resize]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const boxes = useMemo(() => doc.nodes.map(nodeBox), [doc.nodes]);
  const itemFor = useCallback((n: CanvasNode) => (isKnownCanvasNode(n) && n.type === 'file' ? items[n.file] : undefined), [items]);

  const { camera, setCamera, viewport, center, clientToWorld, fit, pan, reveal, world, zoom, zoomTo } = useBoardCamera(slug, boxes, { storage: cameraStorage, step: 'quarter' });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewport]);

  // The drag offset is written straight to the plane, so dragging does not re-render the cards.
  useEffect(
    () =>
      drag.subscribe(() => {
        const [dx, dy] = drag.get();
        plane.current?.style.setProperty('--drag-dx', `${dx}px`);
        plane.current?.style.setProperty('--drag-dy', `${dy}px`);
      }),
    [drag],
  );

  // ------------------------------------------------------------ actions
  const revealNode = useCallback((n: { x: number; y: number; width: number; height: number }) => reveal([n.x, n.y], n.width, n.height), [reveal]);

  const open = useCallback(
    (id: string) => {
      const node = store.doc.nodes.find((n) => n.id === id);
      if (!node) return;
      const target = openTarget(node, itemFor(node));
      if (target?.kind === 'item') void navigate({ to: '/item/$id', params: { id: target.id } });
      else if (target?.kind === 'url') window.open(target.url, '_blank', 'noopener');
    },
    [itemFor, navigate, store],
  );

  const place = useCallback(
    (kind: CreateKind, at: Point) => {
      createNode(store, kind, at);
      announce(kind === 'group' ? 'Added a group' : kind === 'plain' ? 'Added free text' : 'Added a text card');
    },
    [announce, store],
  );
  const placeAtCentre = useCallback((kind: CreateKind) => place(kind, world(center())), [center, place, world]);

  const chooseTool = useCallback(
    (id: ToolId, viaKeyboard: boolean) => {
      if (id === 'library') {
        setLibraryOpen((o) => !o);
        return;
      }
      if (viaKeyboard && (id === 'text' || id === 'plain' || id === 'group')) {
        placeAtCentre(id);
        setTool('select');
        return;
      }
      setTool(id);
    },
    [placeAtCentre],
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAWER_KEY, libraryOpen ? '1' : '0');
    } catch {
      // Private mode: the drawer just starts closed next time.
    }
  }, [libraryOpen]);

  const removeSelected = useCallback(() => {
    const n = store.selection.size;
    if (removeSelection(store)) announce(`Removed ${cards(n)} from the canvas. ${n === 1 ? 'It stays' : 'They stay'} in your library.`);
  }, [announce, store]);

  const registerItems = useCallback((list: LibraryItemInput[]) => {
    setItems((prev) => {
      const fresh = list.filter((item) => !prev[item.path] || prev[item.path].missing);
      return fresh.length ? { ...prev, ...Object.fromEntries(fresh.map((item) => [item.path, itemRef(item)])) } : prev;
    });
  }, []);

  const addItem = useCallback<DrawerProps['addItem']>(
    (item, at) => {
      registerItems([item]);
      const point = at ?? world(center());
      placeItem(store, item, point);
      announce(`Added ${item.title}`);
    },
    [announce, center, registerItems, store, world],
  );

  // ------------------------------------------------------------ gestures and keys
  const gestures = useCanvasGestures({
    store,
    viewport,
    getCamera: () => cameraRef.current,
    setCamera,
    getTool: () => tool,
    setTool,
    isSpaceHeld: () => spaceHeld,
    drag,
    setMoving,
    setResize,
    setMarquee,
    place,
    open,
    announce,
  });

  const pointerWorld = (): Point | null => (pointer.current.inside ? clientToWorld(...pointer.current.client) : null);

  useCanvasKeys({
    store,
    root,
    getTool: () => tool,
    chooseTool,
    setSpaceHeld,
    cancelGesture: gestures.cancel,
    placeAtCentre,
    openSelected: () => {
      const [id] = store.selection;
      if (id) open(id);
    },
    panBy: (dx, dy) => pan(cameraRef.current.x + dx, cameraRef.current.y + dy),
    pastePoint: pointerWorld,
    revealSelection: () => {
      const box = unionBoxes(store.selectedNodes().map(nodeBox));
      if (box) revealNode(box);
    },
    announce,
    blocked: () => !!autosave.conflict,
  });

  const nodeEvents = useMemo<NodeEvents>(
    () => ({
      focus: (id) => {
        if (!store.selection.has(id)) store.select([id]);
        const n = store.doc.nodes.find((x) => x.id === id);
        if (n) revealNode(n);
      },
    }),
    [revealNode, store],
  );

  // ------------------------------------------------------------ paste / drop placement and live updates
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const move = (e: PointerEvent) => (pointer.current = { client: [e.clientX, e.clientY], inside: true });
    const leave = () => (pointer.current.inside = false);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, [viewport]);

  const placementPoint = useRef<(client?: { x: number; y: number }) => Point>(() => [0, 0]);
  placementPoint.current = (client) => {
    const r = viewport.current?.getBoundingClientRect();
    if (client && r && client.x >= r.left && client.x <= r.right && client.y >= r.top && client.y <= r.bottom) return clientToWorld(client.x, client.y);
    return pointerWorld() ?? world(center());
  };
  useEffect(() => provideCapturePlacement((client) => ({ canvas: slug, ...toXY(placementPoint.current(client)) })), [slug]);
  useEffect(
    () =>
      onCapturePlaced((item, placement) => {
        if (placement.canvas !== slug) return;
        addItem(item, [placement.x, placement.y]);
      }),
    [addItem, slug],
  );

  useEffect(
    () =>
      onCanvasEvent(slug, (e) => {
        if (e.data.change === 'deleted') {
          if (e.origin === 'disk') toast(`“${name}” was deleted outside Cabinet`, { tone: 'error' });
          void navigate({ to: '/canvases' });
        } else if (e.data.change === 'renamed' && e.data.oldSlug === slug) {
          void navigate({ to: '/canvases/$slug', params: { slug: e.data.slug }, replace: true });
        } else void autosave.check();
      }),
    [autosave, name, navigate, slug],
  );
  // An item on the canvas was renamed, retitled or deleted: refresh the card data only.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onLibraryEvent((e) => {
      if (!['updated', 'renamed', 'deleted', 'created'].includes(e.kind)) return;
      const paths = new Set(Object.keys(items));
      if (!(e.path && paths.has(e.path)) && !(e.oldPath && paths.has(e.oldPath))) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void getCanvas(slug)
          .then((fresh) => setItems((prev) => ({ ...prev, ...fresh.items })))
          .catch(() => {});
      }, 150);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [items, slug]);

  // ------------------------------------------------------------ what to draw
  const virtual = nodes.length > VIRTUALIZE_ABOVE && size.width > 0;
  const visible = useMemo(() => {
    if (!virtual) return null;
    const area = grow(visibleWorld(camera, size.width, size.height), 240 / camera.scale);
    return new Set(nodes.filter((n) => intersects(area, n) || selection.has(n.id) || moving?.has(n.id)).map((n) => n.id));
  }, [camera, moving, nodes, selection, size, virtual]);
  const shownNodes = visible ? nodes.filter((n) => visible.has(n.id)) : nodes;
  const shownEdges = useMemo(() => {
    if (!visible) return doc.edges;
    const area = grow(visibleWorld(camera, size.width, size.height), 240 / camera.scale);
    return doc.edges.filter((e) => {
      if (visible.has(e.fromNode) || visible.has(e.toNode)) return true;
      const a = nodeById.get(e.fromNode);
      const b = nodeById.get(e.toNode);
      return !!a && !!b && intersects(area, unionBoxes([a, b])!);
    });
  }, [camera, doc.edges, nodeById, size, visible]);

  const placedPaths = useMemo(() => new Set(doc.nodes.flatMap((n) => (isKnownCanvasNode(n) && n.type === 'file' ? [n.file] : []))), [doc.nodes]);

  const toScreen = (b: Box): Box => {
    const [x, y] = worldToScreen(camera, [b.x, b.y]);
    return { x, y, width: b.width * camera.scale, height: b.height * camera.scale };
  };
  const selectedNodes = useMemo(() => nodes.filter((n) => selection.has(n.id)), [nodes, selection]);
  const selectionBox = moving || marquee ? null : unionBoxes(selectedNodes);
  const single = selectedNodes.length === 1 && !moving ? selectedNodes[0] : null;

  const selectionCtx: SelectionContext = {
    store,
    nodes: selectedNodes,
    items,
    itemFor,
    open: (n) => open(n.id),
    remove: removeSelected,
  };

  const cursor = spaceHeld || tool === 'pan' ? 'grab' : tool === 'select' ? undefined : 'crosshair';
  const dotGap = DOT_SPACING * camera.scale;
  // Dots stay locked to the plane; they shrink a little when zoomed out and fade below 30%.
  const dotOpacity = camera.scale >= 0.3 ? 1 : Math.max(0, (camera.scale - 0.15) / 0.15);
  const dotRadius = Math.max(0.6, Math.min(1.1, 1.1 * Math.sqrt(camera.scale)));

  return (
    <NodeEventsContext.Provider value={nodeEvents}>
      <div ref={root} className="cv-root" data-testid="canvas" data-tool={tool} data-gesture={moving ? 'move' : resize ? 'resize' : marquee ? 'marquee' : undefined}>
        <div
          ref={viewport}
          className="cv-viewport"
          role="region"
          aria-label={`Canvas ${name}`}
          aria-describedby={instructions}
          tabIndex={0}
          data-canvas-viewport
          data-cursor={cursor}
          style={{ cursor }}
          {...gestures.handlers}
        >
          <div
            className="cv-dots"
            aria-hidden
            style={{ opacity: dotOpacity, ['--dot-r' as string]: `${dotRadius}px`, backgroundSize: `${dotGap}px ${dotGap}px`, backgroundPosition: `${camera.x - dotGap / 2}px ${camera.y - dotGap / 2}px` }}
          />
          <div ref={plane} className="cv-plane" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }} data-testid="canvas-plane">
            <div className="cv-layer cv-layer-back">
              {shownNodes.filter(isBackLayer).map((n) => (
                <NodeView key={n.id} node={n} selected={selection.has(n.id)} moving={!!moving?.has(n.id)} describedBy={instructions} />
              ))}
            </div>
            <EdgeLayer edges={shownEdges} nodes={nodeById} selected={edgeSelection} moving={moving} drag={drag} />
            <div className="cv-layer cv-layer-front">
              {shownNodes
                .filter((n) => !isBackLayer(n))
                .map((n) => (
                  <NodeView key={n.id} node={n} item={itemFor(n)} selected={selection.has(n.id)} moving={!!moving?.has(n.id)} describedBy={instructions} />
                ))}
            </div>
          </div>
          <SelectionOverlay handlesFor={single ? { id: single.id, box: toScreen(single) } : null} marquee={marquee ? toScreen(marquee) : null}>
            {single && slots.selectionDecorations?.(single)}
          </SelectionOverlay>
        </div>

        {doc.nodes.length === 0 && <EmptyHint />}

        <div className="cv-top-left">
          <NameChip
            name={name}
            status={autosave.status}
            onRetry={() => void autosave.retry()}
            onRename={async (next) => {
              await autosave.flush();
              try {
                const renamed = await actions.rename(slug, next);
                setName(renamed.name);
                announce(`Renamed to ${renamed.name}`);
              } catch (e) {
                toast(e instanceof Error ? e.message : 'Could not rename the canvas', { tone: 'error' });
              }
            }}
            onDuplicate={async () => {
              await autosave.flush();
              await actions.duplicate(slug).catch((e) => toast(e instanceof Error ? e.message : 'Could not duplicate', { tone: 'error' }));
            }}
            onDelete={() => openCanvasDialog({ kind: 'delete', slug, name, leave: true })}
          />
        </div>
        <Toolbar tool={tool} spacePan={spaceHeld} libraryOpen={libraryOpen} onChoose={chooseTool} extra={slots.toolbarExtra} />
        <button
          type="button"
          className="cv-float cv-library-btn"
          aria-pressed={libraryOpen}
          aria-keyshortcuts="L"
          title="Library (L)"
          data-canvas-control
          data-testid="canvas-library-button"
          onClick={() => setLibraryOpen((o) => !o)}
        >
          <PanelRight size={18} strokeWidth={1.7} aria-hidden /> <span>Library</span>
        </button>
        <ZoomControl scale={camera.scale} onZoom={zoom} onZoomTo={(s) => zoomTo(s)} onFit={fit} />
        {selectionBox && selectedNodes.length > 0 && <SelectionBar box={toScreen(selectionBox)} viewport={size} ctx={selectionCtx} actions={slots.selectionActions} />}
        {slots.drawer?.({ open: libraryOpen, close: () => setLibraryOpen(false), store, placed: placedPaths, addItem, registerItems, clientToWorld, viewport, camera, setCamera, announce })}

        <p id={instructions} className="sr-only">
          Arrow keys move the selected card. Enter opens it. Alt with an arrow key resizes it. Delete removes it from the canvas.
          {` This canvas has ${plural(doc.nodes.length, 'card')} and ${plural(doc.edges.length, 'arrow')}.`}
        </p>
        <div className="sr-only" aria-live="polite" data-testid="canvas-announcer">
          {message}
        </div>
        <ConflictDialog conflict={autosave.conflict ? { current: { title: name } } : null} onResolve={(c) => void autosave.resolve(c)} theirsLabel="Use theirs" />
      </div>
    </NodeEventsContext.Provider>
  );
}

function toXY([x, y]: Point) {
  return { x: Math.round(x), y: Math.round(y) };
}
