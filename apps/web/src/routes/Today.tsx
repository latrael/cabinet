import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Check, ExternalLink, Loader2, MessageSquarePlus, Plus } from 'lucide-react';
import {
  api,
  ApiError,
  markTodaySeen,
  saveItem,
  setItemStatus,
  thumbUrl,
  todayQuery,
  type ItemDetail,
  type ItemSummary,
  type PastItem,
  type TodayItem,
  type TodayView,
} from '../lib/api.ts';
import { host, TYPE_ICON, TYPE_LABEL } from '../lib/meta.ts';
import { openCapture, toast } from '../lib/store.ts';
import { isUrl } from '../components/CaptureSheet.tsx';
import { composeBody, splitBody } from '../components/ItemContent.tsx';
import './today.css';

/** Today counts as seen once it has been on screen this long. */
const SEEN_AFTER_MS = 3000;

// ------------------------------------------------------------------ words

function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** "yesterday", "this morning", "Monday", "3 Dec": when `since` was, for the lede. */
export function sinceLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'last time';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days <= 0) return d.getHours() < 12 ? 'this morning' : d.getHours() < 18 ? 'this afternoon' : 'this evening';
  if (days === 1) return 'yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const VIA: Record<string, string> = {
  device: 'from your phone',
  shortcut: 'from your phone',
  ios: 'from your phone',
  email: 'by email',
  telegram: 'from Telegram',
  web: 'from the web app',
  mcp: 'from an agent',
  agent: 'from an agent',
  voice: 'voice memo',
};
const SOURCE: Record<string, string> = {
  device: 'Share Sheet',
  shortcut: 'Share Sheet',
  ios: 'Share Sheet',
  email: 'Email',
  telegram: 'Telegram',
  web: 'Web',
  mcp: 'Agents',
  agent: 'Agents',
  voice: 'Voice',
};
const sourceLabel = (k: string) => SOURCE[k] ?? (k ? k[0].toUpperCase() + k.slice(1) : 'Other');

function duration(seconds: number) {
  const m = Math.round(seconds / 60);
  if (m < 1) return `${Math.round(seconds)} s`;
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
}

function metaLine(item: TodayItem['item']): string {
  const via = item.capturedVia ?? item.captured_via;
  const label = TYPE_LABEL[item.type] ?? item.type;
  const parts = [label[0].toUpperCase() + label.slice(1), item.site ?? host(item.url), via ? (VIA[via] ?? `via ${via}`) : undefined];
  if (item.durationSeconds !== undefined) parts.push(duration(item.durationSeconds));
  else if (item.pageCount !== undefined) parts.push(`${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`);
  return parts.filter(Boolean).join(' · ');
}

const coverOf = (i: ItemSummary) => i.cover ?? (i.type === 'image' || i.type === 'pdf' ? i.attachment : undefined);
const plain = (s: string) => s.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a.replace(/-/g, ' '));

// ------------------------------------------------------------------ actions

/** Append a thought to an item's notes, rebasing once if the file changed meanwhile. */
async function appendThought(id: string, thought: string) {
  for (let attempt = 0; ; attempt++) {
    const d = await api<ItemDetail>(`/api/items/${encodeURIComponent(id)}`);
    const parts = splitBody(d.item.body, d.item.type);
    const notes = parts.notes.trim() ? `${parts.notes.trimEnd()}\n\n${thought}` : thought;
    try {
      return await saveItem(d.item.id, { body: composeBody(notes, parts.rest), baseHash: d.item.hash });
    } catch (e) {
      if (attempt > 0 || !(e instanceof ApiError && e.status === 409)) throw e;
    }
  }
}

function CaptureBar() {
  const qc = useQueryClient();
  const [value, setValue] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (!v || state === 'saving') return;
    setState('saving');
    try {
      await api('/api/capture', { method: 'POST', json: isUrl(v) ? { url: v } : { text: v } });
      setValue('');
      setState('saved');
      void qc.invalidateQueries({ queryKey: todayQuery.queryKey });
      setTimeout(() => setState('idle'), 1400);
    } catch (err) {
      setState('idle');
      toast((err as Error).message, { tone: 'error' });
    }
  };
  return (
    <form className="today-capture card" onSubmit={submit} data-testid="capture-bar">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Paste a link or type a thought. Enter saves it."
        aria-label="Capture"
        enterKeyHint="done"
      />
      <button
        type="button"
        className="btn btn-quiet today-more"
        onClick={() => openCapture(value.trim() ? (isUrl(value.trim()) ? { url: value.trim() } : { text: value }) : {})}
        aria-label="More ways to save: a file, a quote, a note"
        title="More ways to save"
        data-testid="new-capture"
      >
        <Plus size={16} aria-hidden />
      </button>
      <button className="btn btn-primary" disabled={!value.trim() || state === 'saving'}>
        {state === 'saving' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : state === 'saved' ? <Check size={14} aria-hidden /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </button>
    </form>
  );
}

function Thumb({ item }: { item: ItemSummary }) {
  const cover = coverOf(item);
  const [failed, setFailed] = useState(false);
  const Icon = TYPE_ICON[item.type];
  return (
    <div className="today-thumb" aria-hidden>
      {cover && !failed ? <img src={thumbUrl(cover, 320)} alt="" loading="lazy" onError={() => setFailed(true)} /> : Icon ? <Icon size={26} strokeWidth={1.5} /> : null}
    </div>
  );
}

function Thought({ id, onDone }: { id: string; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await appendThought(id, t);
      toast('Added your thought', { tone: 'ok' });
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
      setBusy(false);
    }
  };
  return (
    <div className="today-thought">
      <textarea
        className="field font-serif"
        autoFocus
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What do you make of it?"
        aria-label="Your thought"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') onDone();
        }}
      />
      <div className="today-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={!text.trim() || busy}>
          Add to notes
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function TodayCard({ entry, onDone }: { entry: TodayItem; onDone: (item: ItemSummary, status: 'library' | 'archived') => void }) {
  const { item } = entry;
  const [thinking, setThinking] = useState(false);
  const summary = entry.summary ?? item.excerpt ?? item.why;
  return (
    <article className="today-card card" data-testid="today-card" data-item={item.slug}>
      <Thumb item={item} />
      <div className="min-w-0">
        <div className="today-meta">{metaLine(item)}</div>
        <h3 className="today-title">
          <Link to="/item/$id" params={{ id: item.id }}>
            {item.title}
          </Link>
        </h3>
        {summary && <p className="today-summary">{plain(summary)}</p>}
        {item.tags.length > 0 && (
          <div className="today-tags">
            {item.tags.slice(0, 6).map((t) => (
              <Link key={t} to="/library" search={{ tag: t }} className="chip">
                #{t}
              </Link>
            ))}
          </div>
        )}
        {entry.connections.length > 0 && (
          <div className="today-relates" data-testid="connects-to">
            <div className="today-relates-label">Connects to</div>
            {entry.connections.map((c) => (
              <Link key={c.item.id} to="/item/$id" params={{ id: c.item.id }}>
                <span className="font-serif">{c.item.title}</span>
                {c.reason && <span className="today-reason"> · {c.reason}</span>}
              </Link>
            ))}
          </div>
        )}
        {thinking ? (
          <Thought id={item.id} onDone={() => setThinking(false)} />
        ) : (
          <div className="today-actions">
            <button type="button" className="btn btn-sm today-keep" onClick={() => onDone(item, 'library')} aria-label={`Keep ${item.title}`}>
              <Check size={13} aria-hidden /> Keep
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onDone(item, 'archived')} aria-label={`Archive ${item.title}`}>
              <Archive size={13} aria-hidden /> Archive
            </button>
            <Link to="/item/$id" params={{ id: item.id }} className="btn btn-sm">
              <ExternalLink size={13} aria-hidden /> Open
            </Link>
            <button type="button" className="btn btn-sm" onClick={() => setThinking(true)}>
              <MessageSquarePlus size={13} aria-hidden /> Add a thought
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

function Past({ past }: { past: PastItem[] }) {
  if (!past.length) return null;
  return (
    <section className="today-past" data-testid="from-your-past" aria-labelledby="today-past-title">
      <h2 id="today-past-title" className="today-h2">
        From your past
      </h2>
      {past.map((p) => {
        const saved = new Date(p.item.created).toLocaleDateString(undefined, { month: 'long', year: new Date(p.item.created).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
        const summary = p.summary ?? p.item.excerpt ?? p.item.why;
        return (
          <Link key={p.item.id} to="/item/$id" params={{ id: p.item.id }} className="today-past-item">
            <span className="today-why">
              Saved in {saved} · {p.reason}
            </span>
            <b className="font-serif">{p.item.title}</b>
            {summary && <small className="font-serif">{plain(summary)}</small>}
          </Link>
        );
      })}
    </section>
  );
}

function Sources({ sources }: { sources: Record<string, number> }) {
  const list = Object.entries(sources).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!list.length) return null;
  return (
    <p className="today-sources" data-testid="came-in-from">
      <span className="label block">Came in from</span>
      {list.map(([k, n], i) => (
        <span key={k}>
          {i > 0 && ' · '}
          <b>{sourceLabel(k)}</b> {n}
        </span>
      ))}
    </p>
  );
}

/** Records that Today was looked at, after it has been visible a while, when you leave it. */
function useMarkSeen() {
  const qc = useQueryClient();
  const visibleSince = useRef<number | null>(document.visibilityState === 'visible' ? Date.now() : null);
  useEffect(() => {
    let sent = false;
    const send = () => {
      const since = visibleSince.current;
      if (sent || since === null || Date.now() - since < SEEN_AFTER_MS) return false;
      sent = true;
      void markTodaySeen().catch(() => {});
      return true;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') send();
      else if (visibleSince.current === null) visibleSince.current = Date.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', send);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', send);
      // Leaving the page: the badge and the lede start from now on the next visit.
      if (send()) setTimeout(() => void qc.invalidateQueries({ queryKey: todayQuery.queryKey }), 300);
    };
  }, [qc]);
}

// ------------------------------------------------------------------ page

export function TodayPage() {
  const qc = useQueryClient();
  const today = useQuery(todayQuery);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  useMarkSeen();

  const done = async (item: ItemSummary, status: 'library' | 'archived') => {
    setGone((g) => new Set(g).add(item.id));
    qc.setQueryData<TodayView>(todayQuery.queryKey, (d) => (d ? { ...d, inboxCount: Math.max(0, d.inboxCount - 1) } : d));
    const back = () => setGone((g) => {
      const n = new Set(g);
      n.delete(item.id);
      return n;
    });
    try {
      await setItemStatus(item.id, status);
      toast(status === 'library' ? `Kept “${item.title}”` : `Archived “${item.title}”`, {
        tone: 'ok',
        action: {
          label: 'Undo',
          run: () =>
            void setItemStatus(item.id, 'inbox')
              .then(() => {
                back();
                return qc.invalidateQueries({ queryKey: todayQuery.queryKey });
              })
              .catch((e: Error) => toast(e.message, { tone: 'error' })),
        },
      });
    } catch (e) {
      back();
      void qc.invalidateQueries({ queryKey: todayQuery.queryKey });
      toast((e as Error).message, { tone: 'error' });
    }
  };

  const d = today.data;
  const items = d?.items.filter((t) => !gone.has(t.item.id)) ?? [];
  const since = d?.since ?? null;
  const fresh = since ? items.filter((t) => t.item.created > since).length : items.length;
  const when = since ? sinceLabel(since) : null;

  let lede = '';
  if (d) {
    if (!items.length) lede = 'Nothing waiting.';
    else if (fresh > 0) lede = `${fresh} new ${fresh === 1 ? 'thing' : 'things'} came in${when ? ` since ${when}` : ''}. Cabinet has read ${fresh === 1 ? 'it' : 'them'} and found where ${fresh === 1 ? 'it connects' : 'they connect'}.`;
    else lede = `${items.length} ${items.length === 1 ? 'thing is' : 'things are'} still waiting for you.`;
    if (d.pending > 0) lede += ` Still reading ${d.pending} more.`;
  }

  return (
    <div className="today-page">
      <CaptureBar />
      <h1 className="page-title">{greeting()}</h1>
      <p className="page-lede" data-testid="today-lede">
        {lede || '\u00a0'}
      </p>
      <div className="today-grid">
        <section aria-labelledby="today-list-title" className="min-w-0">
          {today.isPending && <Loader2 className="animate-spin text-faded" aria-label="Loading" />}
          {today.isError && <p role="alert">Today could not be loaded. Is the server running?</p>}
          {d && items.length > 0 && (
            <>
              <h2 id="today-list-title" className="today-h2">
                {fresh > 0 && when ? `New since ${when}` : 'In your inbox'}
              </h2>
              {items.map((t) => (
                <TodayCard key={t.item.id} entry={t} onDone={(item, status) => void done(item, status)} />
              ))}
            </>
          )}
          {d && items.length === 0 && (
            <div className="today-empty" data-testid="today-empty">
              <h2 id="today-list-title" className="today-h2">
                All caught up
              </h2>
              <p className="page-lede">Share something from your phone and it shows up here.</p>
            </div>
          )}
        </section>
        <aside className="today-side">
          <Past past={d?.past ?? []} />
          <Sources sources={d?.sources ?? {}} />
        </aside>
      </div>
    </div>
  );
}
