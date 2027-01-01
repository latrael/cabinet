// What sits beside a canvas: Ask on its right (#44), and the page the app opens beside (see
// shell/Beside.tsx). The canvas area shrinks to make room and keeps its camera.
//
// The right edge holds one thing at a time: opening Ask closes the library drawer and opening the
// drawer closes Ask. On a narrow page Ask lies over the canvas instead.
//
// Keys on the canvas: R opens the selected library card beside, A opens or closes Ask, and Esc (with
// nothing else to cancel) closes what was opened last. Esc inside a panel closes it.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { CanvasNode } from '@cabinet/core/canvas';
import { usePanelWidth } from '../../lib/panel.ts';
import type { PanelsProps } from '../CanvasEditor.tsx';
import { besideItem, closeBeside, getBeside, openBeside, useBeside } from '../../shell/beside.ts';
import { isNarrow } from '../narrow.ts';
import { inCanvasScope } from '../useCanvasKeys.ts';
import { openTarget } from '../nodes/index.tsx';
import { AskPanel, ASK_SIZE } from './AskPanel.tsx';
import './panels.css';

const ASK_OPEN_KEY = 'cabinet.canvas.askOpen';

type PanelId = 'page' | 'ask';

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
        <Sparkles strokeWidth={1.8} aria-hidden />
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

export function CanvasPanels(props: PanelsProps) {
  const { children, name, store, items, itemFor, revealCard, focusCard, viewCentre, remember, libraryOpen, setLibraryOpen, root, announce, blocked, commands } = props;
  const beside = useBeside();
  const pageOpen = !!besideItem(beside);
  /** The card the page beside was opened from. It gets the keyboard back when that closes. */
  const from = useRef<string | null>(null);
  const [askOpen, setAskOpen] = useState(rememberedAsk);
  /** Panels in the order they were opened, the latest last (for Esc). */
  const order = useRef<PanelId[]>([]);
  const [askWidth, setAskWidth] = usePanelWidth(ASK_SIZE);

  // A narrow page starts with the canvas in view, not with Ask over it.
  useLayoutEffect(() => {
    if (isNarrow(root.current)) setAskOpen(false);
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

  const openedItem = useCallback(
    (n: CanvasNode) => {
      const target = openTarget(n, itemFor(n));
      return target?.kind === 'item' ? target.id : null;
    },
    [itemFor],
  );

  /** Open an item beside; from a card, the canvas keeps that card in view. */
  const read = useCallback(
    (itemId: string, nodeId: string | null) => {
      opened('page');
      if (isNarrow(root.current)) {
        closed('ask');
        setAskOpen(false);
      }
      from.current = nodeId;
      openBeside(`item:${itemId}`);
      if (!nodeId) return;
      remember([nodeId]);
      // Once the canvas area has shrunk, nudge the camera only if the card went out of view.
      requestAnimationFrame(() => requestAnimationFrame(() => revealCard(nodeId)));
    },
    [remember, revealCard, root],
  );

  const readNode = useCallback(
    (nodeId: string) => {
      const node = store.doc.nodes.find((n) => n.id === nodeId);
      const target = node ? openTarget(node, itemFor(node)) : null;
      if (target?.kind !== 'item') {
        announce('Select a library card to open it beside');
        return;
      }
      read(target.id, nodeId);
      announce(`Opened ${target.title} beside`);
    },
    [announce, itemFor, read, store],
  );

  // The page beside was closed: back to the card it was opened from.
  const wasOpen = useRef(pageOpen);
  useEffect(() => {
    if (wasOpen.current === pageOpen) return;
    wasOpen.current = pageOpen;
    if (pageOpen) {
      opened('page');
      // Opened from a menu or a link of the app: the selected card is where it came from.
      const open = besideItem(getBeside());
      from.current ??= store.selectedNodes().find((n) => openedItem(n) === open)?.id ?? null;
      return;
    }
    closed('page');
    const card = from.current;
    from.current = null;
    if (!card || !store.doc.nodes.some((n) => n.id === card)) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && !root.current?.contains(active)) return;
      store.select([card]);
      focusCard(card);
    });
  }, [focusCard, openedItem, pageOpen, root, store]);

  useLayoutEffect(() => {
    commands.current = { read: readNode };
  }, [commands, readNode]);

  // R and A on the canvas; Esc closes the latest panel once the canvas has nothing else to cancel.
  const keys = useRef({ readNode, toggleAsk, closeAsk });
  keys.current = { readNode, toggleAsk, closeAsk };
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
        else announce('Select a library card to open it beside');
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
      if (last === 'page') closeBeside();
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

  return (
    <PanelsContext.Provider value={{ askOpen, toggleAsk }}>
      <div className="cv-shell" data-ask={askOpen || undefined}>
        {children}
        <AskPanel
          open={askOpen}
          name={name}
          store={store}
          items={items}
          width={askWidth}
          setWidth={setAskWidth}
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
