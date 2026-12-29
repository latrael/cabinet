import { useEffect, useMemo, useState } from 'react';
import { Dialog } from 'radix-ui';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Frame, Library, Link2, MessageCircle, NotebookPen, Plus, Quote, Search, Settings, Sun, UserRound, type LucideIcon } from 'lucide-react';
import { api, canvasesQuery, type ItemSummary } from '../lib/api.ts';
import { byRecent } from '../canvas/actions.ts';
import { TYPE_ICON, TYPE_LABEL } from '../lib/meta.ts';
import { openCanvasDialog, openCapture, setUi, useUi } from '../lib/store.ts';
import { useNoteActions } from '../notes/actions.ts';
import { isUrl } from './CaptureSheet.tsx';

interface Action {
  id: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
}

export function CommandPalette() {
  const open = useUi((s) => s.palette);
  const mode = useUi((s) => s.paletteMode);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => setUi({ palette: o, paletteMode: 'search' })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[rgba(0,0,0,0.22)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-50 w-[min(600px,94vw)] -translate-x-1/2 overflow-hidden border border-rule-strong bg-card shadow-[var(--shadow-sheet)] focus:outline-none"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          {mode === 'canvases' ? <CanvasPicker /> : <PaletteSearch />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PaletteSearch() {
  const navigate = useNavigate();
  const notes = useNoteActions();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const close = () => setUi({ palette: false });
  const go = (to: string) => {
    close();
    navigate({ to });
  };
  const canvases = useQuery(canvasesQuery);
  const results = useQuery({
    queryKey: ['palette', q],
    queryFn: () => api<{ items: ItemSummary[] }>(`/api/suggest?q=${encodeURIComponent(q)}&limit=8`),
    placeholderData: (p) => p,
  });

  const actions: Action[] = useMemo(() => {
    const a: Action[] = [];
    const t = q.trim();
    if (t && isUrl(t)) a.push({ id: 'save-url', label: `Save link ${t.slice(0, 50)}`, icon: Link2, run: () => openCapture({ url: t }) });
    a.push(
      { id: 'new-note', label: t && !isUrl(t) ? `New note “${t}”` : 'New note', icon: NotebookPen, run: () => void createNote(t && !isUrl(t) ? t : 'Untitled') },
      { id: 'new-canvas', label: 'New canvas', icon: Plus, run: () => openCanvasDialog({ kind: 'new' }) },
      { id: 'open-canvas', label: 'Open canvas…', icon: Frame, run: () => setUi({ paletteMode: 'canvases' }) },
      { id: 'capture', label: t && !isUrl(t) ? `Save “${t.slice(0, 40)}” as a quote` : 'Save a quote or snippet', icon: Quote, run: () => openCapture({ text: t && !isUrl(t) ? t : '', kind: 'quote' }) },
    );
    if (t) a.push({ id: 'search', label: `Search for “${t}”`, icon: Search, run: () => (close(), navigate({ to: '/library', search: { q: t } as any })) });
    a.push(
      { id: 'today', label: 'Go to today', icon: Sun, run: () => go('/') },
      { id: 'library', label: 'Go to library', icon: Library, run: () => go('/library') },
      { id: 'notes', label: 'Go to notes', icon: NotebookPen, run: () => go('/notes') },
      { id: 'canvases', label: 'Go to canvases', icon: Frame, run: () => go('/canvases') },
      { id: 'profile', label: 'Go to profile', icon: UserRound, run: () => go('/profile') },
      { id: 'chat', label: 'Ask your cabinet', icon: MessageCircle, run: () => go('/chat') },
      { id: 'settings', label: 'Settings', icon: Settings, run: () => go('/settings') },
    );
    if (t) for (const c of canvases.data ?? []) a.push({ id: `canvas:${c.slug}`, label: `Open canvas “${c.name}”`, icon: Frame, run: () => go(`/canvases/${encodeURIComponent(c.slug)}`) });
    const ql = t.toLowerCase();
    return a.filter((x) => !ql || ['save-url', 'new-note', 'capture', 'search'].includes(x.id) || x.label.toLowerCase().includes(ql));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, canvases.data]);

  async function createNote(title: string) {
    close();
    await notes.newNote({ title });
  }

  const items = q.trim() ? (results.data?.items ?? []) : [];
  const rows: Array<{ kind: 'item'; item: ItemSummary } | { kind: 'action'; action: Action }> = [
    ...actions.slice(0, q.trim() ? 4 : 99).map((action) => ({ kind: 'action' as const, action })),
    ...items.map((item) => ({ kind: 'item' as const, item })),
    ...(q.trim() ? actions.slice(4).map((action) => ({ kind: 'action' as const, action })) : []),
  ];
  useEffect(() => setSel(0), [q]);

  const run = (i: number) => {
    const r = rows[i];
    if (!r) return;
    if (r.kind === 'item') go(`/${r.item.type === 'note' ? 'notes' : 'item'}/${r.item.id}`);
    else r.action.run();
  };

  return (
    <div>
      <div className="flex items-center gap-2.5 border-b border-rule px-4">
        <Search size={16} className="text-faded" />
        <input
          autoFocus
          className="h-12 flex-1 bg-transparent text-[16px] focus:outline-none"
          placeholder="Search, paste a link, or type a command"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Command"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(rows.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(sel);
            }
          }}
        />
      </div>
      <ul className="max-h-[56vh] overflow-y-auto py-1.5" role="listbox">
        {rows.map((r, i) => {
          const Icon = r.kind === 'item' ? TYPE_ICON[r.item.type] : r.action.icon;
          return (
            <li key={r.kind === 'item' ? r.item.id : r.action.id} role="option" aria-selected={i === sel}>
              <button
                className={`flex w-full items-center gap-3 px-4 py-2 text-left text-[14.5px] ${i === sel ? 'bg-ink text-on-ink' : 'text-ink'}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => run(i)}
              >
                <Icon size={15} strokeWidth={1.7} className={i === sel ? '' : 'text-faded'} />
                <span className={`flex-1 truncate ${r.kind === 'item' ? 'font-serif' : ''}`}>{r.kind === 'item' ? r.item.title : r.action.label}</span>
                {r.kind === 'item' && <span className={`text-[12px] ${i === sel ? 'text-on-ink' : 'text-faded'}`}>{TYPE_LABEL[r.item.type]}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "Open canvas…": pick a canvas by name, most recently edited first. */
function CanvasPicker() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const canvases = useQuery(canvasesQuery);
  const ql = q.trim().toLowerCase();
  const rows = (canvases.data ? byRecent(canvases.data) : []).filter((c) => !ql || c.name.toLowerCase().includes(ql));
  useEffect(() => setSel(0), [q]);
  const open = (i: number) => {
    const c = rows[i];
    if (!c) return;
    setUi({ palette: false, paletteMode: 'search' });
    void navigate({ to: '/canvases/$slug', params: { slug: c.slug } });
  };
  return (
    <div>
      <div className="flex items-center gap-2.5 border-b border-rule px-4">
        <Frame size={16} className="text-faded" />
        <input
          autoFocus
          className="h-12 flex-1 bg-transparent text-[16px] focus:outline-none"
          placeholder="Open canvas…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Canvas name"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(rows.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              open(sel);
            } else if (e.key === 'Backspace' && !q) {
              setUi({ paletteMode: 'search' });
            }
          }}
        />
      </div>
      <ul className="max-h-[56vh] overflow-y-auto py-1.5" role="listbox" aria-label="Canvases">
        {rows.map((c, i) => (
          <li key={c.slug} role="option" aria-selected={i === sel}>
            <button className={`flex w-full items-center gap-3 px-4 py-2 text-left text-[14.5px] ${i === sel ? 'bg-ink text-on-ink' : 'text-ink'}`} onMouseEnter={() => setSel(i)} onClick={() => open(i)}>
              <Frame size={15} strokeWidth={1.7} className={i === sel ? '' : 'text-faded'} />
              <span className="flex-1 truncate font-serif">{c.name}</span>
              <span className={`text-[12px] ${i === sel ? 'text-on-ink' : 'text-faded'}`}>{c.nodeCount} items</span>
            </button>
          </li>
        ))}
        {canvases.isSuccess && rows.length === 0 && <li className="px-4 py-3 text-[14px] text-faded">No canvas by that name.</li>}
      </ul>
    </div>
  );
}
