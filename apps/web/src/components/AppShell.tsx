import { useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from '../lib/api.ts';
import { REF_MIME } from '../lib/go.tsx';
import { LIBRARY_ITEM_MIME } from '../lib/library-drag.ts';
import { capturePlacement, getUi, openCapture, openPalette, setUi } from '../lib/store.ts';
import { Shell } from '../shell/Shell.tsx';
import { isUrl } from './CaptureSheet.tsx';
import { Login } from './Login.tsx';

function isEditable(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  if (!e) return false;
  return e.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) || !!e.closest?.('[contenteditable="true"], .cm-editor');
}

export function AppShell() {
  const [authed, setAuthed] = useState<boolean | null>(null);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuthed(false));
    api('/api/auth/status')
      .then(() => setAuthed(true))
      .catch(() => setAuthed(false));
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target) || getUi().capture || getUi().palette) return;
      const dt = e.clipboardData;
      if (!dt) return;
      // On a canvas, the saved item is placed under the pointer (or at the viewport centre).
      const placement = capturePlacement();
      const files = [...dt.files];
      if (files.length) {
        e.preventDefault();
        openCapture({ files, placement });
        return;
      }
      const text = dt.getData('text/plain');
      if (!text.trim()) return;
      e.preventDefault();
      if (isUrl(text)) openCapture({ url: text.trim(), placement });
      else openCapture({ text, placement });
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (getUi().palette) setUi({ palette: false });
        else openPalette();
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files') || e.dataTransfer?.types.includes('text/uri-list')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt || (e.target as HTMLElement).closest?.('[data-dropzone]')) return;
      // Something of Cabinet's own, let go where it has no place.
      if (dt.types.includes(REF_MIME) || dt.types.includes(LIBRARY_ITEM_MIME)) return;
      const placement = capturePlacement({ x: e.clientX, y: e.clientY });
      const files = [...dt.files];
      if (files.length) {
        e.preventDefault();
        openCapture({ files, placement });
        return;
      }
      const uri = dt.getData('text/uri-list') || dt.getData('text/plain');
      if (uri && isUrl(uri.split('\n')[0])) {
        e.preventDefault();
        openCapture({ url: uri.split('\n')[0].trim(), placement });
      }
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onKey);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, []);

  if (authed === false) return <Login onDone={() => setAuthed(true)} />;
  if (authed === null) return null;
  return <Shell />;
}
