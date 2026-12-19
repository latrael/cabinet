// Keyboard shortcuts and the clipboard for the canvas. Shortcuts are ignored while typing in a
// field, while a dialog or menu is open, and when focus is outside the canvas (the sidebar).

import { useEffect, useRef, type RefObject } from 'react';
import { getUi } from '../lib/store.ts';
import { isUrl } from '../components/CaptureSheet.tsx';
import { cards, copySelection, duplicateSelection, groupSelection, nudgeSelection, pasteFragment, removeSelection, resizeSelection, type CreateKind } from './commands.ts';
import { isFragment, type CanvasFragment } from './doc-ops.ts';
import { NUDGE, NUDGE_BIG, type Point } from './geometry.ts';
import type { CanvasStore } from './store.ts';
import { TOOL_BY_KEY, type Tool, type ToolId } from './Toolbar.tsx';

export const CLIPBOARD_MIME = 'application/x-cabinet-canvas+json';

export interface KeysApi {
  store: CanvasStore;
  root: RefObject<HTMLElement | null>;
  getTool: () => Tool;
  chooseTool: (id: ToolId, viaKeyboard: boolean) => void;
  setSpaceHeld: (held: boolean) => void;
  cancelGesture: () => boolean;
  placeAtCentre: (kind: CreateKind) => void;
  openSelected: () => void;
  panBy: (dx: number, dy: number) => void;
  /** World point to paste at: the pointer when it is over the canvas, else null (offset paste). */
  pastePoint: () => Point | null;
  /** A link was pasted on the canvas: save it to the inbox and place it (cards, #34). */
  pasteLink?: (url: string) => void;
  revealSelection: () => void;
  announce: (message: string) => void;
  /** True while something modal is open on the canvas page (the conflict dialog). */
  blocked: () => boolean;
  /** Shift+T: tidy up (lay the cards out along their arrows). */
  tidy?: () => void;
}

const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function isTyping(el: EventTarget | null) {
  const e = el as HTMLElement | null;
  return !!e && (e.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) || !!e.closest?.('[contenteditable="true"], .cm-editor'));
}

/**
 * Should a key or clipboard event act on the canvas? Not while typing, while a dialog, menu or
 * sheet is open, or when focus is outside the canvas. Shared with the arrow keys (useArrows).
 */
export function inCanvasScope(e: Event, root: HTMLElement | null, blocked: boolean): boolean {
  if (blocked || isTyping(e.target)) return false;
  const ui = getUi();
  if (ui.palette || ui.capture || ui.canvasDialog) return false;
  const t = e.target as Node | null;
  if (t instanceof Element && t.closest('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return false;
  return (t as unknown) === document || t === document.body || t === document.documentElement || !!(t && root?.contains(t));
}

export function useCanvasKeys(apiValue: KeysApi) {
  const api = useRef(apiValue);
  api.current = apiValue;
  /** Cards copied from this canvas, with the text written to the system clipboard alongside. */
  const clipboard = useRef<{ fragment: CanvasFragment; text: string; pastes: number } | null>(null);

  useEffect(() => {
    const inScope = (e: Event) => inCanvasScope(e, api.current.root.current, api.current.blocked());

    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !inScope(e)) return;
      const a = api.current;
      const store = a.store;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // Enter and Space on a focused control (toolbar, zoom, chip) belong to that control.
      if ((key === 'Enter' || key === ' ') && e.target instanceof Element && e.target.closest('button, a[href], [role="menuitem"]')) return;

      if (key === ' ' && !mod) {
        e.preventDefault(); // no button activation or page scroll
        if (!e.repeat) a.setSpaceHeld(true);
        return;
      }
      if (key === 'Escape') {
        if (a.cancelGesture()) return e.preventDefault();
        if (a.getTool() !== 'select') return a.chooseTool('select', true);
        if (store.selection.size || store.edgeSelection.size) {
          store.clearSelection();
          a.announce('Selection cleared');
        }
        return;
      }
      if (mod && !e.altKey) {
        if (key === 'z') {
          e.preventDefault();
          const entry = e.shiftKey ? store.redo() : store.undo();
          if (entry) a.announce(`${e.shiftKey ? 'Redone' : 'Undone'}: ${entry.label}`);
          return;
        }
        if (key === 'y' && !e.shiftKey) {
          e.preventDefault();
          const entry = store.redo();
          if (entry) a.announce(`Redone: ${entry.label}`);
          return;
        }
        if (key === 'a' && !e.shiftKey) {
          e.preventDefault();
          store.selectAll();
          a.announce(`Selected ${cards(store.selection.size)}`);
          return;
        }
        if (key === 'd' && !e.shiftKey) {
          e.preventDefault(); // not the browser's bookmark shortcut
          const n = duplicateSelection(store);
          if (n) a.announce(`Duplicated ${cards(n)}`);
          return;
        }
        return;
      }
      if (e.altKey && !ARROWS[key]) return;

      if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault();
        const n = store.selection.size;
        if (removeSelection(store)) {
          a.announce(n ? `Removed ${cards(n)} from the canvas. ${n === 1 ? 'It stays' : 'They stay'} in your library.` : 'Removed the arrow');
          a.root.current?.querySelector<HTMLElement>('[data-canvas-viewport]')?.focus();
        }
        return;
      }
      if (key === 'Enter') {
        const tool = a.getTool();
        if (tool === 'text' || tool === 'plain' || tool === 'group') {
          e.preventDefault();
          a.placeAtCentre(tool);
          a.chooseTool('select', false);
          return;
        }
        if (store.selection.size === 1) {
          e.preventDefault();
          a.openSelected();
        }
        return;
      }
      const arrow = ARROWS[key];
      if (arrow) {
        e.preventDefault();
        const step = e.shiftKey ? NUDGE_BIG : NUDGE;
        if (!store.selection.size) return a.panBy(-arrow[0] * 96, -arrow[1] * 96);
        if (e.altKey) {
          const n = resizeSelection(store, arrow[0] * step, arrow[1] * step);
          if (n) a.announce(`Resized ${cards(n)}`);
        } else {
          const n = nudgeSelection(store, arrow[0] * step, arrow[1] * step);
          if (n) a.announce(`Moved ${cards(n)} ${key.replace('Arrow', '').toLowerCase()}`);
        }
        a.revealSelection();
        return;
      }
      if (e.shiftKey && key === 't' && !mod && !e.altKey && a.tidy) {
        e.preventDefault();
        a.tidy();
        return;
      }
      if (e.shiftKey) return;
      const tool = TOOL_BY_KEY.get(key);
      if (tool) {
        e.preventDefault();
        if (tool.id === 'group' && store.selection.size) {
          if (groupSelection(store)) a.announce('Grouped the selection');
          return;
        }
        a.chooseTool(tool.id, false);
      }
    };

    const keyup = (e: KeyboardEvent) => {
      if (e.key === ' ') api.current.setSpaceHeld(false);
    };
    const blur = () => api.current.setSpaceHeld(false);

    const copy = (e: ClipboardEvent) => {
      if (!inScope(e) || !e.clipboardData) return;
      const selected = window.getSelection();
      if (selected && !selected.isCollapsed && selected.toString().trim()) return; // copying text from a card
      const fragment = copySelection(api.current.store);
      if (!fragment) return;
      e.preventDefault();
      const text = fragment.nodes.map((n) => (typeof n.text === 'string' ? n.text : typeof n.file === 'string' ? n.file : typeof n.url === 'string' ? n.url : n.type)).join('\n');
      e.clipboardData.setData(CLIPBOARD_MIME, JSON.stringify(fragment));
      e.clipboardData.setData('text/plain', text);
      clipboard.current = { fragment, text, pastes: 0 };
      api.current.announce(`Copied ${cards(fragment.nodes.length)}`);
    };

    // Capture phase, so copied cards are pasted here before the app's paste handler opens the capture sheet.
    const paste = (e: ClipboardEvent) => {
      if (!inScope(e) || !e.clipboardData) return;
      let fragment: CanvasFragment | null = null;
      try {
        const raw = e.clipboardData.getData(CLIPBOARD_MIME);
        const parsed = raw ? JSON.parse(raw) : null;
        if (isFragment(parsed)) fragment = parsed;
      } catch {
        fragment = null;
      }
      const mine = clipboard.current;
      if (!fragment && mine && e.clipboardData.getData('text/plain') === mine.text && !e.clipboardData.files.length) fragment = mine.fragment;
      if (!fragment) {
        // A link is saved straight to the inbox and placed under the pointer. Text and files go
        // to the app shell, which opens the capture sheet and places the result here.
        const text = e.clipboardData.getData('text/plain').trim();
        if (api.current.pasteLink && !e.clipboardData.files.length && text && !/\s/.test(text) && isUrl(text)) {
          e.preventDefault();
          e.stopPropagation();
          api.current.pasteLink(text.startsWith('www.') ? `https://${text}` : text);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const at = api.current.pastePoint();
      const repeat = mine ? ++mine.pastes : 1;
      const n = pasteFragment(api.current.store, fragment, at ?? undefined, repeat);
      if (n) api.current.announce(`Pasted ${cards(n)}`);
    };

    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    document.addEventListener('copy', copy);
    document.addEventListener('paste', paste, true);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      document.removeEventListener('copy', copy);
      document.removeEventListener('paste', paste, true);
    };
  }, []);
}
