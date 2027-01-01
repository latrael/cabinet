import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { api, type ItemDetail } from '../lib/api.ts';
import { Button } from '../ui/ui.tsx';
import './quick-capture.css';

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

  const Icon = state.kind === 'saving' ? Loader2 : state.kind === 'saved' ? Check : TriangleAlert;
  return (
    <div className="quick" data-testid="quick-capture">
      <div role={state.kind === 'error' ? 'alert' : 'status'}>
        <span className={`quick-sign c-${state.kind === 'saved' ? 'green' : state.kind === 'error' ? 'red' : 'gray'}`}>
          <Icon className={state.kind === 'saving' ? 'animate-spin' : undefined} aria-hidden />
        </span>
        <h1>{state.kind === 'saving' ? 'Saving to Cabinet…' : state.kind === 'error' ? 'Not saved' : state.duplicate ? 'Already saved' : 'Saved'}</h1>
        {state.kind === 'saved' && <p className="quick-title">{state.title}</p>}
        {state.kind === 'saved' && <p>This window closes by itself.</p>}
        {state.kind === 'error' && <p>{state.message}</p>}
      </div>
      {state.kind === 'error' && <Button onClick={() => window.close()}>Close</Button>}
    </div>
  );
}
