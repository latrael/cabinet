import { useEffect, useState } from 'react';
import { Outlet, useMatches } from '@tanstack/react-router';
import { api, setUnauthorizedHandler } from '../lib/api.ts';
import { useLibraryEvents } from '../lib/events.ts';
import { capturePlacement, getUi, openCapture, setUi } from '../lib/store.ts';
import { CanvasDialogs } from '../canvas/CanvasDialogs.tsx';
import { CaptureSheet, isUrl } from './CaptureSheet.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { PhoneHeader, Sidebar, TabBar } from './Sidebar.tsx';
import { Toasts } from './Toasts.tsx';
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
        setUi((s) => ({ palette: !s.palette, paletteMode: 'search' }));
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files') || e.dataTransfer?.types.includes('text/uri-list')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt || (e.target as HTMLElement).closest?.('[data-dropzone]')) return;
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

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** The page fills the main area edge to edge with no page scroll (the canvas). */
    fullBleed?: boolean;
  }
}

/** Sidebar on the left (a tab bar at the bottom on phones), the page on the right. The SSE stream keeps both live. */
function Shell() {
  useLibraryEvents();
  const fullBleed = useMatches({ select: (matches) => matches.some((m) => m.staticData?.fullBleed) });
  return (
    <div className="app-shell" data-full-bleed={fullBleed || undefined}>
      <Sidebar />
      <main className="app-main">
        <PhoneHeader />
        {fullBleed ? (
          <Outlet />
        ) : (
          <div className="mx-auto w-full max-w-[1140px] px-4 pt-4 pb-24 md:px-10 md:pt-8">
            <Outlet />
          </div>
        )}
      </main>
      <TabBar />
      <CaptureSheet />
      <CommandPalette />
      <CanvasDialogs />
      <Toasts />
    </div>
  );
}
