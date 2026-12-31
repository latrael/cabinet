// The canvas page's side panels, Knovum style: the reader on the left (#43) and Ask on the
// right (#44). They sit beside the canvas area, which shrinks to make room and keeps its camera.
//
// The right side holds one thing at a time: opening Ask closes the library drawer and opening
// the drawer closes Ask (the drawer lives over the canvas's right edge, so the two would stack
// up beside each other and squeeze the canvas). The reader on the left works with either.
// On phones each panel is a full-screen sheet and only one is shown at a time.
//
// Keys on the canvas: R reads the selected library card, A opens or closes Ask, and Esc (with
// nothing else to cancel) closes the panel opened last. Esc inside a panel closes it.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { usePanelWidth } from '../../lib/panel.ts';
import type { PanelsProps } from '../CanvasEditor.tsx';
import { inCanvasScope } from '../useCanvasKeys.ts';
import { openTarget } from '../nodes/index.tsx';
import { AskPanel, ASK_SIZE } from './AskPanel.tsx';
import { READER_SIZE, ReaderPanel } from './ReaderPanel.tsx';
import './panels.css';

const PHONE_QUERY = '(max-width: 899px)';
/** Below this canvas-area width the floating controls take their phone places (toolbar at the bottom). */
const COMPACT_BELOW = 640;
/** The library drawer's width over the canvas area (library-drawer.css). */
const DRAWER_WIDTH = 330;
const ASK_OPEN_KEY = 'cabinet.canvas.askOpen';

type PanelId = 'reader' | 'ask';

interface PanelsUi {
  askOpen: boolean;
  toggleAsk: () => void;
}
const PanelsContext = createContext<PanelsUi | null>(null);

/** `slots.panels` for the canvas editor. */
export function canvasPanels(props: PanelsProps) {
  return <CanvasPanels {...props} />;
}

/** `slots.toolbarExtra`: the Ask button at the end of the toolbar. */
export function AskToolButton() {
  const ui = useContext(PanelsContext);
  if (!ui) return null;
  return (
    <>
      <span className="cv-divider" aria-hidden />
      <button
        type="button"
        className="cv-tool"
        data-tool="ask"
        aria-pressed={ui.askOpen}
        aria-label="Ask"
        aria-keyshortcuts="A"
        title="Ask about this canvas (A)"
        onClick={ui.toggleAsk}
        data-testid="canvas-ask-button"
      >
        <Sparkles size={19} strokeWidth={1.7} aria-hidden />
      </button>
    </>
  );
}

function rememberedAsk() {
  try {
    return sessionStorage.getItem(ASK_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function isPhone() {
  return typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches;
}

export function CanvasPanels(props: PanelsProps) {
  const { children, name, store, items, itemFor, revealCard, focusCard, viewCentre, openItem, libraryOpen, setLibraryOpen, root, announce, blocked, commands } = props;
  /** The reader: the items read (Back steps through them) and the card it was opened from. */
  const [reader, setReader] = useState<{ trail: string[]; nodeId: string | null } | null>(null);
  const [askOpen, setAskOpen] = useState(() => rememberedAsk() && !isPhone());
  /** Panels in the order they were opened, the latest last (for Esc). */
  const order = useRef<PanelId[]>([]);
  const [readerWidth, setReaderWidth] = usePanelWidth(READER_SIZE);
  const [askWidth, setAskWidth] = usePanelWidth(ASK_SIZE);

  const [areaWidth, setAreaWidth] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const on = () => setAreaWidth(el.clientWidth);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root]);

  const opened = (id: PanelId) => (order.current = [...order.current.filter((x) => x !== id), id]);
  const closed = (id: PanelId) => (order.current = order.current.filter((x) => x !== id));

  useEffect(() => {
    try {
      sessionStorage.setItem(ASK_OPEN_KEY, askOpen ? '1' : '0');
    } catch {
      /* private mode */
    }
  }, [askOpen]);

  const openAsk = useCallback(() => {
    opened('ask');
    setAskOpen(true);
    setLibraryOpen(false);
    if (isPhone()) setReader(null);
  }, [setLibraryOpen]);

  const closeAsk = useCallback(() => {
    closed('ask');
    setAskOpen(false);
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest('.cv-panel')) root.current?.querySelector<HTMLElement>('[data-tool="ask"]')?.focus({ preventScroll: true });
    });
  }, [root]);

  const toggleAsk = useCallback(() => (askOpen ? closeAsk() : openAsk()), [askOpen, closeAsk, openAsk]);

  // The drawer and Ask share the right side.
  const lastLibrary = useRef(libraryOpen);
  useEffect(() => {
    if (libraryOpen && !lastLibrary.current && askOpen) {
      closed('ask');
      setAskOpen(false);
    }
    lastLibrary.current = libraryOpen;
  }, [askOpen, libraryOpen]);

  /** Read an item; from a card, the canvas keeps that card in view beside the panel. */
  const read = useCallback(
    (itemId: string, nodeId: string | null) => {
      opened('reader');
      setReader((cur) => (cur && !nodeId ? { ...cur, trail: [...cur.trail, itemId] } : { trail: [itemId], nodeId }));
      if (isPhone()) {
        closed('ask');
        setAskOpen(false);
      } else if (nodeId) {
        // Once the canvas area has shrunk, nudge the camera only if the card went out of view.
        requestAnimationFrame(() => requestAnimationFrame(() => revealCard(nodeId)));
      }
    },
    [revealCard],
  );

  const readNode = useCallback(
    (nodeId: string) => {
      const node = store.doc.nodes.find((n) => n.id === nodeId);
      const target = node ? openTarget(node, itemFor(node)) : null;
      if (target?.kind !== 'item') {
        announce('Select a library card to read it');
        return;
      }
      read(target.id, nodeId);
      announce(`Reading ${target.title}`);
    },
    [announce, itemFor, read, store],
  );

  const closeReader = useCallback(() => {
    closed('reader');
    const from = reader?.nodeId;
    setReader(null);
    // Back to the card it was opened from.
    requestAnimationFrame(() => {
      if (from && store.doc.nodes.some((n) => n.id === from)) {
        store.select([from]);
        focusCard(from);
      } else root.current?.querySelector<HTMLElement>('[data-canvas-viewport]')?.focus({ preventScroll: true });
    });
  }, [focusCard, reader?.nodeId, root, store]);

  useLayoutEffect(() => {
    commands.current = { read: readNode };
  }, [commands, readNode]);

  // R and A on the canvas; Esc closes the latest panel once the canvas has nothing else to cancel.
  const keys = useRef({ readNode, toggleAsk, closeReader, closeAsk });
  keys.current = { readNode, toggleAsk, closeReader, closeAsk };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = root.current;
      if (!inCanvasScope(e, el, blocked())) return;
      const key = e.key.toLowerCase();
      if (key === 'r' && !e.shiftKey) {
        e.preventDefault();
        const sel = [...store.selection];
        if (sel.length === 1) keys.current.readNode(sel[0]);
        else announce('Select a library card to read it');
      } else if (key === 'a' && !e.shiftKey) {
        e.preventDefault();
        keys.current.toggleAsk();
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = root.current;
      if (!el || !inCanvasScope(e, el, blocked())) return;
      if (el.dataset.gesture || (el.dataset.tool && el.dataset.tool !== 'select') || store.selection.size || store.edgeSelection.size) return;
      if (el.querySelector('.cv-drawer[data-open]')) return; // the drawer closes first
      const last = order.current[order.current.length - 1];
      if (!last) return;
      e.preventDefault();
      if (last === 'reader') keys.current.closeReader();
      else keys.current.closeAsk();
    };
    window.addEventListener('keydown', onKey);
    // Bubble phase on window, after the canvas has had its turn at Esc (gesture, tool, selection).
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onEscape);
    };
  }, [announce, blocked, root, store]);

  const readerOpen = !!reader;
  // What is left of the canvas area beside the panels (and over it, the drawer).
  const compact = (readerOpen || askOpen) && areaWidth > 0 && areaWidth - (libraryOpen ? DRAWER_WIDTH : 0) < COMPACT_BELOW;
  return (
    <PanelsContext.Provider value={{ askOpen, toggleAsk }}>
      <div className="cv-shell" data-reader={readerOpen || undefined} data-ask={askOpen || undefined} data-compact={compact || undefined}>
        {reader && (
          <ReaderPanel
            trail={reader.trail}
            width={readerWidth}
            setWidth={setReaderWidth}
            othersWidth={askOpen ? askWidth : 0}
            onOpenItem={(id) => read(id, null)}
            onBack={() => setReader((cur) => (cur && cur.trail.length > 1 ? { ...cur, trail: cur.trail.slice(0, -1) } : cur))}
            onClose={closeReader}
            onFullPage={(id) => openItem(id, reader.nodeId ? [reader.nodeId] : [])}
          />
        )}
        {children}
        <AskPanel
          open={askOpen}
          name={name}
          store={store}
          items={items}
          width={askWidth}
          setWidth={setAskWidth}
          othersWidth={readerOpen ? readerWidth : 0}
          revealCard={revealCard}
          focusCard={focusCard}
          viewCentre={viewCentre}
          readItem={(id) => read(id, null)}
          announce={announce}
          onClose={closeAsk}
        />
      </div>
    </PanelsContext.Provider>
  );
}
