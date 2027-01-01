// `/inbox`: what came in and hasn't been looked at. Keep it, archive it, say what it is, or add a thought.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Archive, Check, ChevronDown, Loader2, MessageSquarePlus, MoreHorizontal, Plus } from 'lucide-react';
import { DAY_KIND, kindForType, kindIdOf } from '@cabinet/core/kinds';
import { api, ApiError, markTodaySeen, saveItem, setItemStatus, thumbUrl, todayQuery, type ItemDetail, type ItemSummary, type TodayItem, type TodayView } from '../lib/api.ts';
import { assignKind, learn, useKinds } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { host, relTime } from '../lib/meta.ts';
import { coverOf } from '../lib/pictures.ts';
import { getUi, openCapture, toast } from '../lib/store.ts';
import { isUrl } from '../components/CaptureSheet.tsx';
import { composeBody, splitBody } from '../components/ItemContent.tsx';
import { opening } from '../home/show.ts';
import { Menu, MenuButton, RightClick } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Button, IconButton, Mention, Tag, Tile } from '../ui/ui.tsx';
import './inbox.css';

/** The inbox counts as seen once it has been on screen this long. */
const SEEN_AFTER_MS = 3000;

type Filed = 'library' | 'archived';

// ------------------------------------------------------------------ words

/** "yesterday", "this morning", "Monday", "3 Dec": when you last looked. */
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
const viaLabel = (via: string) => VIA[via] ?? VIA[via.split(':')[0]] ?? `via ${via}`;

function duration(seconds: number) {
  const m = Math.round(seconds / 60);
  if (m < 1) return `${Math.round(seconds)} s`;
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
}

/** Where it is from, how it came in, how long it is and when. */
function factsOf(item: TodayItem['item']): string[] {
  const via = item.capturedVia ?? item.captured_via;
  const size = item.durationSeconds !== undefined ? duration(item.durationSeconds) : item.pageCount !== undefined ? `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}` : undefined;
  return [item.site ?? host(item.url), via && viaLabel(via), size, relTime(item.created)].filter((x): x is string => !!x);
}

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`;

// ------------------------------------------------------------------ saving something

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
    <form className="in-capture" onSubmit={submit} data-testid="capture-bar">
      <IconButton
        icon={Plus}
        label="More ways to save: a file, a quote, a note"
        title="More ways to save"
        data-testid="new-capture"
        onClick={() => openCapture(value.trim() ? (isUrl(value.trim()) ? { url: value.trim() } : { text: value }) : {})}
      />
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Paste a link or type a thought" aria-label="Capture" enterKeyHint="done" />
      <Button type="submit" disabled={state === 'idle' && !value.trim()}>
        {state === 'saving' ? <Loader2 className="animate-spin" aria-hidden /> : state === 'saved' ? <Check aria-hidden /> : null}
        {state === 'saved' ? 'Saved' : 'Save'}
      </Button>
    </form>
  );
}

// ------------------------------------------------------------------ one thing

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
    <div className="in-thought">
      <textarea
        className="field"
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
      <div>
        <Button onClick={() => void save()} disabled={!text.trim() || busy}>
          Add to notes
        </Button>
        <button type="button" className="ui-vtab" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** What it is to you. Pressing it offers the other kinds. */
function KindMenu({ item, onKind }: { item: ItemSummary; onKind: (kind: string) => void }) {
  const kinds = useKinds();
  const now = kindIdOf(item, kinds);
  const kind = kinds.find((k) => k.id === now);
  if (!kind) return null;
  const Icon = iconOf(kind.icon);
  return (
    <Menu entries={[{ head: 'This is' }, ...kinds.filter((k) => k.id !== DAY_KIND).map((k) => ({ label: k.name, face: <Tile icon={k.icon} color={k.color} />, hint: k.id === now ? 'Now' : undefined, run: () => onKind(k.id) }))]}>
      <button type="button" className={`ui-kind in-kind c-${kind.color}`} aria-label={`${kind.name}. Change what it is`} title="Change what it is">
        <Icon strokeWidth={1.8} aria-hidden />
        {kind.name}
        <ChevronDown strokeWidth={1.8} aria-hidden />
      </button>
    </Menu>
  );
}

function Picture({ item }: { item: ItemSummary }) {
  const info = itemInfo(item, useKinds());
  const [failed, setFailed] = useState(false);
  // The first page of a PDF, or the picture it has. A print would say nothing about it.
  const src = coverOf(item, {}) ?? (item.type === 'pdf' ? item.attachment : undefined);
  return (
    <div className={`in-picture c-${info.color}`} aria-hidden>
      {src && !failed ? <img src={thumbUrl(src, 320)} alt="" loading="lazy" onError={() => setFailed(true)} /> : <Tile icon={info.icon} color={info.color} size="lg" />}
    </div>
  );
}

interface EntryProps {
  entry: TodayItem;
  thinking: boolean;
  onThink: (on: boolean) => void;
  onFile: (status: Filed) => void;
  onKind: (kind: string) => void;
}

function Entry({ entry, thinking, onThink, onFile, onKind }: EntryProps) {
  const { item } = entry;
  const menu = useRefMenu();
  const info = itemInfo(item, useKinds());
  const summary = entry.summary ?? item.excerpt ?? item.why;
  return (
    <RightClick entries={menu(info)}>
      <article className="in-entry" data-testid="inbox-card" data-item={item.slug} data-id={item.id}>
        <Picture item={item} />
        <div className="in-what">
          <h3>
            <RefLink to={info.ref} item={item} className="in-title">
              {item.title}
            </RefLink>
          </h3>
          <div className="in-facts">
            <KindMenu item={item} onKind={onKind} />
            {factsOf(item).map((f) => (
              <span key={f}>{f}</span>
            ))}
          </div>
          {summary && <p className="in-summary">{opening(summary)}</p>}
          {entry.connections.length > 0 && (
            <ul className="in-links" data-testid="connects-to" aria-label="Goes with">
              {entry.connections.map((c) => (
                <li key={c.item.id}>
                  <Mention item={c.item} />
                  {c.reason && <span>{c.reason}</span>}
                </li>
              ))}
            </ul>
          )}
          {item.tags.length > 0 && (
            <div className="in-tags">
              {item.tags.slice(0, 6).map((t) => (
                <Tag key={t} tag={t} />
              ))}
            </div>
          )}
          {thinking && <Thought id={item.id} onDone={() => onThink(false)} />}
        </div>
        <div className="in-acts">
          <Button icon={Check} onClick={() => onFile('library')} aria-label={`Keep ${item.title}`}>
            Keep
          </Button>
          <Button icon={Archive} onClick={() => onFile('archived')} aria-label={`Archive ${item.title}`}>
            Archive
          </Button>
          <IconButton icon={MessageSquarePlus} label="Add a thought" on={thinking} onClick={() => onThink(!thinking)} />
          <MenuButton label={`More for ${item.title}`} entries={menu(info)}>
            <MoreHorizontal strokeWidth={1.8} aria-hidden />
          </MenuButton>
        </div>
      </article>
    </RightClick>
  );
}

// ------------------------------------------------------------------ the page

/** Records that the inbox was looked at, after it has been visible a while, when you leave it. */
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
      // Leaving the page: "since you last looked" starts from now on the next visit.
      if (send()) setTimeout(() => void qc.invalidateQueries({ queryKey: todayQuery.queryKey }), 300);
    };
  }, [qc]);
}

/** Keep or archive: gone from the list at once, and back with Undo. */
function useFile() {
  const qc = useQueryClient();
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const back = (ids: string[]) => {
    setGone((g) => new Set([...g].filter((id) => !ids.includes(id))));
    void qc.invalidateQueries({ queryKey: todayQuery.queryKey });
  };
  const file = async (items: ItemSummary[], status: Filed) => {
    const ids = items.map((i) => i.id);
    setGone((g) => new Set([...g, ...ids]));
    // The count in the sidebar goes along.
    qc.setQueryData<TodayView>(todayQuery.queryKey, (d) => {
      const left = d?.items.filter((t) => !ids.includes(t.item.id)) ?? [];
      return d && { ...d, items: left, inboxCount: d.inboxCount - (d.items.length - left.length) };
    });
    const done: string[] = [];
    try {
      for (const id of ids) {
        await setItemStatus(id, status);
        done.push(id);
      }
    } catch (e) {
      back(ids.filter((id) => !done.includes(id)));
      toast((e as Error).message, { tone: 'error' });
      if (!done.length) return;
    }
    // From here the list itself knows. One that comes back to the inbox later has to show again.
    void qc.invalidateQueries({ queryKey: todayQuery.queryKey }).then(() => setGone((g) => new Set([...g].filter((id) => !done.includes(id)))));
    const undo = async () => {
      try {
        for (const id of done) await setItemStatus(id, 'inbox');
      } catch (e) {
        toast((e as Error).message, { tone: 'error' });
      }
      back(done);
    };
    const what = done.length === 1 ? `“${items.find((i) => i.id === done[0])!.title}”` : things(done.length);
    toast(`${status === 'library' ? 'Kept' : 'Archived'} ${what}`, { tone: 'ok', action: { label: 'Undo', run: () => void undo() }, ms: done.length > 1 ? 8000 : undefined });
  };
  return { gone, file };
}

const entries = () => [...document.querySelectorAll<HTMLElement>('.in-entry')];

export function InboxPage() {
  const qc = useQueryClient();
  const kinds = useKinds();
  const today = useQuery(todayQuery);
  const { gone, file } = useFile();
  const [thinking, setThinking] = useState<string | null>(null);
  useMarkSeen();

  const d = today.data;
  const items = d?.items.filter((t) => !gone.has(t.item.id)) ?? [];
  const since = d?.since ?? null;
  const fresh = since ? items.filter((t) => t.item.created > since) : items;
  const waiting = since ? items.filter((t) => t.item.created <= since) : [];
  const when = since ? sinceLabel(since) : null;
  // The server sends the newest thirty.
  const more = d ? Math.max(0, d.inboxCount - d.items.length) : 0;

  const setKind = async (item: ItemSummary, kind: string) => {
    // The kind its type has anyway doesn't need to be written down.
    const say = kind === kindForType(item.type, kinds) ? null : kind;
    const now = { ...item, kind: say ?? undefined };
    learn([now]);
    qc.setQueryData<TodayView>(todayQuery.queryKey, (v) => v && { ...v, items: v.items.map((t) => (t.item.id === item.id ? { ...t, item: now } : t)) });
    try {
      await assignKind([item.id], say);
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
      void qc.invalidateQueries({ queryKey: todayQuery.queryKey });
    }
  };

  // Up and down go through the list, and letters do what the buttons say.
  const act = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    act.current = (e) => {
      const at = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || getUi().palette || getUi().capture || at.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return;
      const all = entries();
      const here = all.findIndex((el) => el.contains(document.activeElement));
      const focus = (el: HTMLElement | undefined) => {
        el?.querySelector<HTMLElement>('.in-title')?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: 'nearest' });
      };
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Somewhere else on the page the arrow keys scroll.
        if (here < 0 && document.activeElement !== document.body) return;
        e.preventDefault();
        return focus(all[here < 0 ? 0 : here + (e.key === 'ArrowDown' ? 1 : -1)]);
      }
      const entry = here >= 0 && items.find((t) => t.item.id === all[here].dataset.id);
      if (!entry) return;
      const key = e.key.toLowerCase();
      if (key === 'k' || key === 'a') {
        e.preventDefault();
        focus(all[here + 1] ?? all[here - 1]);
        void file([entry.item], key === 'k' ? 'library' : 'archived');
      } else if (key === 't') {
        e.preventDefault();
        setThinking(entry.item.id);
      }
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => act.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  let lede = '';
  if (d) {
    if (!items.length) lede = more ? 'Getting the next ones.' : 'Nothing is waiting.';
    else if (since && fresh.length) lede = `${things(fresh.length)} came in since ${when}.`;
    else lede = `${things(items.length + more)} ${items.length + more === 1 ? 'is' : 'are'} waiting for you.`;
    if (d.pending > 0) lede += ` Cabinet is still reading ${d.pending} of them.`;
  }

  const list = (title: string, entries: TodayItem[]) =>
    entries.length > 0 && (
      <section className="in-list" aria-label={title}>
        <header>
          <h2>{title}</h2>
          {entries.length > 1 && (
            <>
              <button type="button" className="ui-vtab" onClick={() => void file(entries.map((t) => t.item), 'library')}>
                Keep all {entries.length}
              </button>
              <button type="button" className="ui-vtab" onClick={() => void file(entries.map((t) => t.item), 'archived')}>
                Archive all {entries.length}
              </button>
            </>
          )}
        </header>
        {entries.map((t) => (
          <Entry
            key={t.item.id}
            entry={t}
            thinking={thinking === t.item.id}
            onThink={(on) => setThinking(on ? t.item.id : null)}
            onFile={(status) => void file([t.item], status)}
            onKind={(kind) => void setKind(t.item, kind)}
          />
        ))}
      </section>
    );

  return (
    <div className="in-page">
      <h1 className="page-title">Inbox</h1>
      <p className="page-lede" data-testid="inbox-lede">
        {lede || '\u00a0'}
      </p>
      <CaptureBar />
      {today.isPending && <Loader2 className="animate-spin text-faded" aria-label="Loading" />}
      {today.isError && <p role="alert">The inbox could not be loaded. Is the server running?</p>}
      {list(when ? `New since ${when}` : 'Waiting for you', fresh)}
      {list(when ? 'Waiting longer' : '', waiting)}
      {items.length > 0 && more > 0 && <p className="in-more">{things(more)} more. They show up as you go through these.</p>}
      {items.length > 0 && (
        <p className="in-keys" aria-hidden>
          <kbd>↑</kbd>
          <kbd>↓</kbd> move <kbd>K</kbd> keep <kbd>A</kbd> archive <kbd>T</kbd> add a thought <kbd>↵</kbd> open
        </p>
      )}
      {d && !items.length && !more && (
        <div className="in-empty" data-testid="inbox-empty">
          <Tile icon="inbox" color="blue" size="lg" />
          <h2>All caught up</h2>
          <p>What you save lands here first: links and pictures from your phone, mail and messages you forward, pages from the browser, and what your agents find. Keep what is worth keeping and archive the rest.</p>
          <div>
            <Button icon={Plus} onClick={() => openCapture()}>
              Save something
            </Button>
            <Link to="/settings/capture" className="ui-vtab">
              Ways to save
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
