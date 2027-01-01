import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { isKnownCanvasNode, type CanvasDetail, type CanvasFileRef, type CanvasItemRef, type CanvasNode } from '@cabinet/core/canvas';
import type { Item } from '@cabinet/core/types';
import { applyTidyPlan, tidyCanvas, type TidyPlan } from '@cabinet/core/canvas-tidy';
import { api, getCanvas, setCanvasLinkNotes, tidyCanvasLayout, type ItemDetail } from '../lib/api.ts';
import { localCameraStorage, unionBoxes, visibleWorld, worldToScreen, type Camera } from '../lib/camera.ts';
import { onCanvasEvent, onLibraryEvent } from '../lib/events.ts';
import { onCapturePlaced, openCanvasDialog, provideCapturePlacement, toast } from '../lib/store.ts';
import { useBoardCamera } from '../lib/useBoardCamera.ts';
import { useKinds } from '../lib/base.ts';
import { ConflictDialog } from '../components/ConflictDialog.tsx';
import { useCanvasActions } from './actions.ts';
import { CanvasMenu } from './CanvasMenu.tsx';
import { ArrowEditorHost } from './ArrowEditor.tsx';
import { ArrowOverlay } from './ArrowOverlay.tsx';
import { useCanvasAutosave } from './autosave.ts';
import { cards, createNode, editText, groupSelection, placeItem, removeSelection, renameGroup, type CreateKind } from './commands.ts';
import { nodeBox, updateNodes } from './doc-ops.ts';
import { EdgeLayer } from './EdgeLayer.tsx';
import { arrowDescriptions } from './edges.ts';
import { EmptyHint } from './EmptyHint.tsx';
import { displayNode, DOT_SPACING, grow, IMAGE_COVER_MAX, intersects, sizeFix, snap, VIRTUALIZE_ABOVE, type Box, type Point } from './geometry.ts';
import { CanvasKindsContext, newCardSize } from './kinds.ts';
import { LinkTitlesContext, useCanvasLinkTitles } from './link-titles.ts';
import { NameChip } from './NameChip.tsx';
import { NodeEventsContext, NodeView, type NodeEvents } from './NodeView.tsx';
import { isBackLayer, isEditable, nodeRenderer, openTarget } from './nodes/index.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { SelectionOverlay } from './SelectionOverlay.tsx';
import type { SelectionAction, SelectionContext } from './selection-actions.tsx';
import { CanvasStore } from './store.ts';
import { Toolbar, type Tool, type ToolId } from './Toolbar.tsx';
import { useArrows } from './useArrows.ts';
import { Signal, useCanvas, useSignal } from './useCanvas.ts';
import { useCanvasGestures } from './useCanvasGestures.ts';
import { useCanvasKeys } from './useCanvasKeys.ts';
import { ZoomControl } from './ZoomControl.tsx';
import './canvas.css';

/** Cameras live in localStorage per canvas slug, never in the `.canvas` file. */
const cameraStorage = localCameraStorage('cabinet.canvas.camera.');

/** The card that was opened, so coming Back to the canvas selects it again. Per tab. */
const RETURN_KEY = 'cabinet.canvas.return.';
function rememberReturn(slug: string, ids: string[]) {
  try {
    sessionStorage.setItem(RETURN_KEY + slug, JSON.stringify(ids));
  } catch {
    /* storage blocked: Back still returns to the same camera */
  }
}
function takeReturn(slug: string): string[] {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY + slug);
    sessionStorage.removeItem(RETURN_KEY + slug);
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** The canvas's name lies over its top and the tools over its bottom. */
const OVER = { top: 36, bottom: 24 };

/** Label of the undo step that places a library card (see `placeItem`); an image's fitted height is folded into it. */
const PLACE_LABEL = 'Add card';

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
  /** What sits beside the canvas area, which shrinks to make room: Ask (#44), and the page opened beside. */
  panels?: (props: PanelsProps) => ReactNode;
}

/** What the side panels may do on the canvas. */
export interface PanelCommands {
  /** Open a library card's item beside. */
  read?: (nodeId: string) => void;
}

export interface PanelsProps {
  /** The canvas area. The panels render it between them. */
  children: ReactNode;
  name: string;
  store: CanvasStore;
  items: Record<string, CanvasFileRef>;
  itemFor: (node: CanvasNode) => CanvasFileRef | undefined;
  /** Select a card and bring it into view. */
  revealCard: (id: string) => void;
  /** Give the keyboard back to a card without moving the camera. */
  focusCard: (id: string) => void;
  /** The middle of what is visible, in world coordinates. */
  viewCentre: () => Point;
  /** Coming back to this canvas later selects these cards. */
  remember: (nodeIds: string[]) => void;
  libraryOpen: boolean;
  setLibraryOpen: (open: boolean) => void;
  /** The canvas area's element (`.cv-root`), for keyboard scope. */
  root: RefObject<HTMLDivElement | null>;
  announce: (text: string) => void;
  /** True while something modal is open on the canvas page. */
  blocked: () => boolean;
  /** Filled in by the panels: what the selection bar can ask of them. */
  commands: { current: PanelCommands };
}

/** A library item as the canvas needs it; the optional fields fill in the card before the next save. */
export type LibraryItemInput = Pick<Item, 'path' | 'type' | 'id' | 'title' | 'slug' | 'status' | 'updated' | 'why'> &
  Partial<Pick<CanvasItemRef, 'kind' | 'excerpt' | 'cover' | 'attachment' | 'url' | 'site'>>;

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
  const { path, id, slug, type, kind, title, status, updated, why, excerpt, cover, attachment, url, site } = item;
  return { path, missing: false, id, slug, type, kind, title, status, updated, why, excerpt, cover, attachment, url, site };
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

/**
 * `revealItem`: an item id whose cards are selected and brought into view when the canvas opens
 * (the `?item=` search param, from an item page's "On canvases"). Read once, on mount.
 */
export function CanvasEditor({ detail, slots = {}, revealItem }: { detail: CanvasDetail; slots?: CanvasEditorSlots; revealItem?: string }) {
  const slug = detail.slug;
  const navigate = useNavigate();
  const actions = useCanvasActions();
  const kinds = useKinds();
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
  /** The text card, free text or group whose text or name is being edited in place. */
  const [editing, setEditing] = useState<string | null>(null);
  /** Image cards placed in this visit whose height should follow their picture once it loads. */
  const pendingFit = useRef(new Set<string>());
  /** The text node whose edit was the latest step, so its rendered height can be folded into it. */
  const lastTextEdit = useRef<{ id: string; label: string } | null>(null);
  const [message, setMessage] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const root = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ client: Point; inside: boolean }>({ client: [0, 0], inside: false });
  const instructions = useId();
  const panelCommands = useRef<PanelCommands>({});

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
  // Sizes below a card's minimum (files from other tools) are drawn at the minimum; see `displayBox`.
  const nodes = useMemo(() => doc.nodes.map((n) => (resize && n.id === resize.id ? ({ ...n, ...resize.box } as CanvasNode) : displayNode(n))), [doc.nodes, resize]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const boxes = useMemo(() => doc.nodes.map(nodeBox), [doc.nodes]);
  const itemFor = useCallback((n: CanvasNode) => (isKnownCanvasNode(n) && n.type === 'file' ? items[n.file] : undefined), [items]);

  const { camera, setCamera, viewport, center, clientToWorld, fit, pan, reveal, world, zoom, zoomTo } = useBoardCamera(slug, boxes, { storage: cameraStorage, step: 'quarter', over: OVER });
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

  // ------------------------------------------------------------ tidy up
  const [tidying, setTidying] = useState(false);
  /** Set by a tidy so the view fits the new layout once it has rendered. */
  const fitAfterTidy = useRef(false);
  useEffect(() => {
    if (!fitAfterTidy.current) return;
    fitAfterTidy.current = false;
    fit();
  }, [boxes, fit]);

  /** Lay the cards out along their arrows: the server's plan (with meaning), or the same layout worked out here. */
  const tidy = useCallback(async () => {
    if (tidying || !store.doc.nodes.length) return;
    setTidying(true);
    try {
      let plan: TidyPlan;
      let meaning = false;
      try {
        ({ plan, meaning } = await tidyCanvasLayout(slug, store.doc));
      } catch {
        plan = tidyCanvas(store.doc);
      }
      const n = store.doc.nodes.length;
      if (!store.commit('Tidy up', (d) => applyTidyPlan(d, plan))) {
        toast('Already tidy');
        return;
      }
      fitAfterTidy.current = true;
      const parts = [`Tidied ${cards(n)}`];
      if (plan.flows) parts.push(`${plan.flows} ${plan.flows === 1 ? 'flow' : 'flows'}`);
      if (meaning && plan.nearby) parts.push(`${plan.nearby} placed by meaning`);
      const text = parts.join(', ');
      announce(`${text}. Undo to put them back.`);
      toast(text, { tone: 'ok', action: { label: 'Undo', run: () => void store.undo() } });
    } finally {
      setTidying(false);
    }
  }, [announce, slug, store, tidying]);

  // ------------------------------------------------------------ actions
  const revealNode = useCallback((n: { x: number; y: number; width: number; height: number }) => reveal([n.x, n.y], n.width, n.height), [reveal]);

  /** Open an item page; Back (or Esc there) returns to this canvas, the same view and the same card. */
  const openItem = useCallback(
    (itemId: string, nodeIds: string[] = []) => {
      if (nodeIds.length) rememberReturn(slug, nodeIds);
      void navigate({ to: '/item/$id', params: { id: itemId }, state: (prev) => ({ ...prev, cabinetCanvas: slug }) });
    },
    [navigate, slug],
  );

  /** Double-click, Enter or Open: open a library item or link; edit a text card or a group's name in place. */
  const open = useCallback(
    (id: string) => {
      const node = store.doc.nodes.find((n) => n.id === id);
      if (!node) return;
      if (isEditable(node)) {
        if (!store.selection.has(id)) store.select([id]);
        setEditing(id);
        return;
      }
      const target = openTarget(node, itemFor(node));
      if (target?.kind === 'item') openItem(target.id, [id]);
      else if (target?.kind === 'url') window.open(target.url, '_blank', 'noopener');
    },
    [itemFor, openItem, store],
  );

  const place = useCallback(
    (kind: CreateKind, at: Point) => {
      const id = createNode(store, kind, at);
      announce(kind === 'group' ? 'Added a group' : kind === 'plain' ? 'Added free text. Type to write it.' : 'Added a text card. Type to write it.');
      // Open it for typing once the click that placed it is over (its mousedown would take the focus back).
      if (kind !== 'group') requestAnimationFrame(() => setEditing(id));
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
      // Group wraps the selection, or drops an empty group in the middle of the view.
      if (id === 'group') {
        if (store.selection.size) {
          if (groupSelection(store)) announce('Grouped the selection');
        } else placeAtCentre('group');
        setTool('select');
        return;
      }
      if (viaKeyboard && (id === 'text' || id === 'plain')) {
        placeAtCentre(id);
        setTool('select');
        return;
      }
      setTool(id);
    },
    [announce, placeAtCentre, store],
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
      const id = placeItem(store, item, point, item.type === 'link' && !item.cover ? undefined : newCardSize(item, kinds));
      if (item.type === 'image') pendingFit.current.add(id);
      announce(`Added ${item.title}`);
    },
    [announce, center, kinds, registerItems, store, world],
  );

  /** A link pasted on the canvas is saved to the inbox at once and placed where the pointer is. */
  const pasteLinkRef = useRef<(url: string) => Promise<void>>(async () => {});
  pasteLinkRef.current = async (url: string) => {
    const at = pointerWorld() ?? world(center());
    toast('Saving the link…', { ms: 1600 });
    try {
      const result = await api<ItemDetail & { duplicate?: boolean }>('/api/capture', { method: 'POST', json: { url } });
      addItem(result.item, at);
      toast(result.duplicate ? 'Already in your library. Placed it here.' : 'Saved to your inbox', { tone: 'ok' });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the link', { tone: 'error' });
    }
  };
  const pasteLink = (url: string) => pasteLinkRef.current(url);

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
    besideOf: (id) => {
      const node = store.doc.nodes.find((n) => n.id === id);
      const { read } = panelCommands.current;
      return read && node && openTarget(node, itemFor(node))?.kind === 'item' ? () => read(id) : null;
    },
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
    pasteLink: (url) => void pasteLink(url),
    revealSelection: () => {
      const box = unionBoxes(store.selectedNodes().map(nodeBox));
      if (box) revealNode(box);
    },
    announce,
    blocked: () => !!autosave.conflict,
    tidy: () => void tidy(),
  });

  /** Focus moved to a card by the app itself (after editing, or coming Back): keep the camera still. */
  const quietFocus = useRef(false);
  const focusQuietly = useCallback((id: string) => {
    const el = root.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);
    if (!el) return;
    quietFocus.current = true;
    el.focus({ preventScroll: true });
    quietFocus.current = false;
  }, []);

  const followLink = useRef<NodeEvents['followLink']>(() => {});
  followLink.current = (link) => {
    if (link.url) window.open(link.url, '_blank', 'noopener');
    else if (link.id) openItem(link.id, [...store.selection]);
    else if (link.ref)
      void api<{ id: string | null }>(`/api/resolve?ref=${encodeURIComponent(link.ref)}`)
        .then((r) => (r.id ? openItem(r.id, [...store.selection]) : toast(`“${link.ref}” is not in your library yet`)))
        .catch(() => toast('Could not follow that link', { tone: 'error' }));
  };

  // Arrows (#35): connection dots, Connect, the C key and the arrow editor.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const arrows = useArrows({
    store,
    viewport,
    root,
    clientToWorld,
    getNodes: () => nodesRef.current,
    nodeName: (n) => nodeRenderer(n).label(n, itemFor(n)).replace(/^Open /, ''),
    announce,
    getTool: () => tool,
    blocked: () => !!autosave.conflict,
    // Open the new connected text card for typing once the pointer gesture is over.
    editNode: (id) => requestAnimationFrame(() => setEditing(id)),
  });
  const hiddenEdge = useSignal(arrows.controller.hidden);

  const nodeEvents = useMemo<NodeEvents>(
    () => ({
      focus: (id) => {
        if (!store.selection.has(id)) store.select([id]);
        const n = store.doc.nodes.find((x) => x.id === id);
        if (n && !quietFocus.current) revealNode(nodeBox(n));
      },
      finishEditing: (id, value, fitHeight) => {
        setEditing((cur) => (cur === id ? null : cur));
        const node = store.doc.nodes.find((n) => n.id === id);
        if (!node) return;
        if (node.type === 'group') {
          if (renameGroup(store, id, value)) announce(value.trim() ? `Renamed the group to ${value.trim()}` : 'Removed the group name');
        } else if (editText(store, id, value, fitHeight)) {
          lastTextEdit.current = { id, label: node.cabinetStyle === 'plain' ? 'Edit free text' : 'Edit text card' };
          announce('Saved the text');
        } else lastTextEdit.current = null;
        // Give the keyboard back to the card, unless the person clicked somewhere else.
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (!active || active === document.body) focusQuietly(id);
        });
      },
      fitText: (id, height) => {
        const last = lastTextEdit.current;
        lastTextEdit.current = null;
        if (!last || last.id !== id) return;
        store.amend(last.label, (doc) => {
          const n = doc.nodes.find((x) => x.id === id);
          return n && height > nodeBox(n).height ? updateNodes(doc, { [id]: { ...sizeFix(n), height: Math.ceil(height / 8) * 8 } }) : doc;
        });
      },
      imageLoaded: (id, natural, bodyHeight) => {
        if (!pendingFit.current.delete(id)) return;
        store.amend(PLACE_LABEL, (doc) => {
          const n = doc.nodes.find((x) => x.id === id);
          if (!n) return doc;
          const picture = Math.min(IMAGE_COVER_MAX, (nodeBox(n).width * natural.height) / natural.width);
          const height = Math.max(snap(picture + bodyHeight), 120);
          return height === n.height ? doc : updateNodes(doc, { [id]: { ...sizeFix(n), height } });
        });
      },
      followLink: (link) => followLink.current(link),
    }),
    [announce, focusQuietly, revealNode, store],
  );

  // Coming Back from an item page: select the card that was opened and give it the keyboard.
  useEffect(() => {
    const ids = takeReturn(slug).filter((id) => store.doc.nodes.some((n) => n.id === id));
    if (!ids.length) return;
    store.select(ids);
    requestAnimationFrame(() => focusQuietly(ids[0]));
  }, [focusQuietly, slug, store]);

  // Opened for an item ("On canvases" on its page): select its cards, bring them into view, focus the first.
  const [revealOnOpen] = useState(revealItem);
  useEffect(() => {
    if (!revealOnOpen) return;
    const shown = store.doc.nodes.filter((n) => {
      const ref = isKnownCanvasNode(n) && n.type === 'file' ? detail.items[n.file] : undefined;
      return !!ref && !ref.missing && ref.id === revealOnOpen;
    });
    if (!shown.length) return;
    store.select(shown.map((n) => n.id));
    revealNode(unionBoxes(shown.map(nodeBox))!);
    revealNode(nodeBox(shown[0])); // when they do not all fit, at least the first
    requestAnimationFrame(() => focusQuietly(shown[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Editing ends if the node goes away (undo, an external change).
  const editingNode = editing ? doc.nodes.find((n) => n.id === editing) : undefined;
  const editingId = editingNode ? editing : null;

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
          autosave.discard();
          void navigate({ to: '/canvases' });
        } else if (e.data.change === 'renamed' && e.data.oldSlug === slug) {
          const next = e.data.slug;
          void autosave.moveTo(next).then(() => navigate({ to: '/canvases/$slug', params: { slug: next }, replace: true }));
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

  const linkTitles = useCanvasLinkTitles(doc.nodes);
  // The arrows are SVG, hidden from screen readers; each card describes its own instead.
  const arrowText = useMemo(
    () =>
      arrowDescriptions(doc.edges, (id) => {
        const n = nodeById.get(id);
        return n ? nodeRenderer(n).label(n, itemFor(n)).replace(/^Open /, '') : null;
      }),
    [doc.edges, itemFor, nodeById],
  );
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
    announce,
    connect: (n) => arrows.startConnect(n.id),
    beside: slots.panels ? (n) => panelCommands.current.read?.(n.id) : undefined,
  };

  const cursor = spaceHeld || tool === 'pan' ? 'grab' : tool === 'select' ? undefined : 'crosshair';
  const dotGap = DOT_SPACING * camera.scale;
  // Dots stay locked to the plane; they shrink a little when zoomed out and fade below 30%.
  const dotOpacity = camera.scale >= 0.3 ? 1 : Math.max(0, (camera.scale - 0.15) / 0.15);
  const dotRadius = Math.max(0.6, Math.min(1.1, 1.1 * Math.sqrt(camera.scale)));

  const canvasArea = (
    <NodeEventsContext.Provider value={nodeEvents}>
      <CanvasKindsContext.Provider value={kinds}>
        <LinkTitlesContext.Provider value={linkTitles}>
          <div ref={root} className="cv-root" data-testid="canvas" data-tool={tool} data-gesture={moving ? 'move' : resize ? 'resize' : marquee ? 'marquee' : undefined}>
            <CanvasMenu
              store={store}
              itemFor={itemFor}
              clientToWorld={clientToWorld}
              open={open}
              connect={arrows.startConnect}
              remove={removeSelected}
              place={place}
              group={() => chooseTool('group', true)}
              openLibrary={() => setLibraryOpen(true)}
              tidy={() => void tidy()}
              fit={fit}
            >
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
                      <NodeView key={n.id} node={n} selected={selection.has(n.id)} moving={!!moving?.has(n.id)} editing={editingId === n.id} describedBy={instructions} arrows={arrowText.get(n.id)} />
                    ))}
                  </div>
                  <EdgeLayer edges={shownEdges} nodes={nodeById} selected={edgeSelection} moving={moving} drag={drag} hidden={hiddenEdge} />
                  <div className="cv-layer cv-layer-front">
                    {shownNodes
                      .filter((n) => !isBackLayer(n))
                      .map((n) => (
                        <NodeView key={n.id} node={n} item={itemFor(n)} selected={selection.has(n.id)} moving={!!moving?.has(n.id)} editing={editingId === n.id} describedBy={instructions} arrows={arrowText.get(n.id)} />
                      ))}
                  </div>
                </div>
                <SelectionOverlay handlesFor={single ? { id: single.id, box: toScreen(single) } : null} marquee={marquee ? toScreen(marquee) : null}>
                  {single && slots.selectionDecorations?.(single)}
                </SelectionOverlay>
                <ArrowOverlay
                  controller={arrows.controller}
                  camera={camera}
                  nodes={nodeById}
                  edges={doc.edges}
                  selection={selection}
                  edgeSelection={edgeSelection}
                  busy={!!moving || !!resize || !!marquee || spaceHeld || tool !== 'select'}
                  onDotDown={arrows.beginDotDrag}
                  onEndDown={arrows.beginEndDrag}
                />
              </div>
            </CanvasMenu>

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
                exportSource={() => ({ name, doc: store.doc, selection: store.selection, items, linkTitles, kinds })}
                linkNotes={doc.cabinetLinkNotes === true}
                onLinkNotes={async (on) => {
                  await autosave.flush();
                  try {
                    await setCanvasLinkNotes(slug, on);
                    await autosave.check();
                    toast(on ? 'Arrows between notes now link them' : 'Arrows no longer link notes; the links they added are gone', { tone: 'ok' });
                  } catch (e) {
                    toast(e instanceof Error ? e.message : 'Could not change the setting', { tone: 'error' });
                  }
                }}
              />
            </div>
            <Toolbar tool={tool} spacePan={spaceHeld} libraryOpen={libraryOpen} onChoose={chooseTool} onTidy={() => void tidy()} tidying={tidying} extra={slots.toolbarExtra} />
            <ZoomControl scale={camera.scale} onZoom={zoom} onZoomTo={(s) => zoomTo(s)} onFit={fit} minimap={{ nodes, camera, viewport: size, setCamera }} />
            {selectionBox && selectedNodes.length > 0 && <SelectionBar box={barBox(toScreen(selectionBox), selectionBox, selectedNodes)} viewport={size} ctx={selectionCtx} actions={slots.selectionActions} />}
            <ArrowEditorHost
              controller={arrows.controller}
              store={store}
              edges={doc.edges}
              nodes={nodeById}
              camera={camera}
              viewport={size}
              onClose={() => arrows.closeEditor()}
              announce={announce}
            />
            {slots.drawer?.({ open: libraryOpen, close: () => setLibraryOpen(false), store, placed: placedPaths, addItem, registerItems, clientToWorld, viewport, camera, setCamera, announce })}

            <p id={instructions} className="sr-only">
              Arrow keys move the selected card. Enter opens it. On a text card or a group name, Enter edits it in place. Alt with an arrow key resizes it. Delete removes it from the canvas. C connects it to
              another card with an arrow. Enter on a selected arrow edits its label.
              {` This canvas has ${plural(doc.nodes.length, 'card')} and ${plural(doc.edges.length, 'arrow')}.`}
            </p>
            <div className="sr-only" aria-live="polite" data-testid="canvas-announcer">
              {message}
            </div>
            <ConflictDialog conflict={autosave.conflict ? { current: { title: name } } : null} onResolve={(c) => void autosave.resolve(c)} theirsLabel="Use theirs" />
          </div>
        </LinkTitlesContext.Provider>
      </CanvasKindsContext.Provider>
    </NodeEventsContext.Provider>
  );
  if (!slots.panels) return canvasArea;
  return slots.panels({
    children: canvasArea,
    name,
    store,
    items,
    itemFor,
    revealCard: (id) => {
      const n = store.doc.nodes.find((x) => x.id === id);
      if (!n) return;
      store.select([id]);
      revealNode(n);
    },
    focusCard: focusQuietly,
    viewCentre: () => world(center()),
    remember: (ids) => rememberReturn(slug, ids),
    libraryOpen,
    setLibraryOpen,
    root,
    announce,
    blocked: () => !!autosave.conflict,
    commands: panelCommands,
  });
}

/** A group's name tab sticks out above its frame: keep the selection bar clear of it so the tab can still be dragged. */
const GROUP_TAB_RISE = 18;
function barBox(screen: Box, world: Box, nodes: CanvasNode[]): Box {
  const tabOnTop = nodes.some((n) => isBackLayer(n) && n.y === world.y);
  return tabOnTop ? { ...screen, y: screen.y - GROUP_TAB_RISE, height: screen.height + GROUP_TAB_RISE } : screen;
}

function toXY([x, y]: Point) {
  return { x: Math.round(x), y: Math.round(y) };
}
