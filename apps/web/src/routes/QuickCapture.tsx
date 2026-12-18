import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { api, type ItemDetail } from '../lib/api.ts';

/** A random v4 UUID; `crypto.randomUUID` only exists on HTTPS and localhost. */
function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * `/capture?url=…&title=…`: the bookmarklet's popup. Saves the page on open, says so, and closes
 * itself. It covers the whole window so the app around it doesn't show in the small popup.
 */
export function QuickCapturePage() {
  const [state, setState] = useState<{ kind: 'saving' } | { kind: 'saved'; title: string; duplicate: boolean } | { kind: 'error'; message: string }>({ kind: 'saving' });
  const started = useRef(false);
  const params = new URLSearchParams(location.search);
  const url = params.get('url') ?? '';
  const title = params.get('title') ?? '';

  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice in development
    started.current = true;
    if (!/^https?:\/\//i.test(url)) {
      setState({ kind: 'error', message: 'Nothing to save: this page has no web address.' });
      return;
    }
    api<ItemDetail>('/api/capture', { method: 'POST', json: { url, title: title.trim() || undefined }, headers: { 'Idempotency-Key': uuid() } })
      .then((r) => {
        setState({ kind: 'saved', title: r.item.title, duplicate: !!r.duplicate });
        setTimeout(() => window.close(), 1200);
      })
      .catch((e: Error) => setState({ kind: 'error', message: e.message }));
  }, [url, title]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-paper p-6" data-testid="quick-capture">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        {state.kind === 'saving' && (
          <>
            <Loader2 size={28} className="animate-spin text-faded" />
            <p className="font-serif text-[18px]">Saving to Cabinet…</p>
          </>
        )}
        {state.kind === 'saved' && (
          <>
            <Check size={30} className="text-lamp" strokeWidth={2.4} />
            <p className="font-serif text-[20px]" role="status">
              {state.duplicate ? 'Already saved' : 'Saved'}
            </p>
            <p className="line-clamp-2 text-[13.5px] text-faded">{state.title}</p>
            <p className="text-[12px] text-faded">This window closes by itself.</p>
          </>
        )}
        {state.kind === 'error' && (
          <>
            <TriangleAlert size={28} className="text-alert" />
            <p className="font-serif text-[18px]">Not saved</p>
            <p className="text-[13.5px] text-alert" role="alert">
              {state.message}
            </p>
            <button type="button" className="btn" onClick={() => window.close()}>
              Close
            </button>
          </>
        )}
      </div>
    </div>
  );
}
