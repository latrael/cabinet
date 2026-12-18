import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { LayoutGrid, List, Search, Share2, X } from 'lucide-react';
import { MATCH_LABELS, type ItemType } from '@cabinet/core/types';
import { api, thumbUrl, type ItemSummary, type SearchHit } from '../lib/api.ts';
import { writeLibraryItemDrag } from '../lib/library-drag.ts';
import { host, TYPE_ICON, TYPE_LABEL } from '../lib/meta.ts';
import { ItemRow } from '../components/ItemCard.tsx';
import { GraphCanvas, type GraphData } from '../components/GraphCanvas.tsx';
import './library.css';

const PAGE = 60;
const GRAPH_LIMIT = 200;
const VIEWS = [
  { value: 'list', label: 'List', icon: List },
  { value: 'cards', label: 'Grid', icon: LayoutGrid },
  { value: 'graph', label: 'Graph', icon: Share2 },
] as const;
type LibraryView = (typeof VIEWS)[number]['value'];
type LibrarySearch = { type?: string; tag?: string; view?: string; sort?: string; q?: string; inbox?: string };

/** The kind chips. `type` in the URL holds a kind key (or, from old links, one item type). */
export const KINDS: Array<{ key: string; label: string; types: ItemType[] }> = [
  { key: 'ideas', label: 'Ideas', types: ['note', 'text', 'quote'] },
  { key: 'links', label: 'Links', types: ['link', 'article'] },
  { key: 'videos', label: 'Videos', types: ['video'] },
  { key: 'voice', label: 'Voice', types: ['audio'] },
  { key: 'pdfs', label: 'PDFs', types: ['pdf'] },
  { key: 'images', label: 'Images', types: ['image'] },
];
const kindOf = (type?: string) => (type ? KINDS.find((k) => k.key === type || (k.types as string[]).includes(type)) : undefined);


function preferences() {
  let view: LibraryView = 'cards';
  let size = 3;
  try {
    const savedView = localStorage.getItem('cabinet:library-view');
    if (savedView === 'list' || savedView === 'graph') view = savedView;
    const savedSize = Number(localStorage.getItem('cabinet:library-size'));
    if (Number.isInteger(savedSize) && savedSize >= 2 && savedSize <= 5) size = savedSize;
  } catch {
    // Storage can be unavailable in private contexts.
  }
  return { view, size };
}

function remember(key: 'view' | 'size', value: string) {
  try { localStorage.setItem(`cabinet:library-${key}`, value); } catch { /* The choice still applies this session. */ }
}

function durationLabel(seconds: number) {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
}

function GalleryCard({ item }: { item: ItemSummary }) {
  const cover = item.cover ?? (item.type === 'image' || item.type === 'pdf' ? item.attachment : undefined);
  const excerpt = (item.why ?? item.excerpt)?.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_match, target: string, alias: string) => alias || target.replace(/-/g, ' '));
  const source = item.type === 'link' ? host(item.url) : item.site;
  const metadata = item.durationSeconds !== undefined ? durationLabel(item.durationSeconds)
    : item.pageCount !== undefined ? `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}` : undefined;
  return (
    <article className="library-tile" data-item={item.slug} data-type={item.type} draggable onDragStart={(event) => writeLibraryItemDrag(event.dataTransfer, item)}>
      <Link to="/item/$id" params={{ id: item.id }} className="block" draggable={false}>
        {cover && (
          <img className="library-tile-image" src={thumbUrl(cover, 600)} loading="lazy" alt="" draggable={false} onError={(event) => { event.currentTarget.hidden = true; }} />
        )}
        <div className="library-tile-content">
          <div className="library-tile-type">
            <span>{TYPE_LABEL[item.type]}{source ? ` · ${source}` : ''}</span>
            {metadata && <span className="library-media-chip">{metadata}</span>}
          </div>
          {item.type === 'quote' && excerpt ? (
            <><blockquote className="item-title library-tile-quote">“{excerpt.replace(/^[>\s“"]+|[”"]+$/g, '')}”</blockquote><p className="library-tile-credit">{item.title}</p></>
          ) : (
            <><h3 className="item-title library-tile-title">{item.title}</h3>{excerpt && <p className="library-tile-excerpt">{excerpt}</p>}</>
          )}
        </div>
      </Link>
    </article>
  );
}

function LibraryGraph({ filters }: { filters: string }) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string>();
  const graph = useQuery({
    queryKey: ['items', 'library-graph', filters],
    queryFn: () => api<GraphData & { total: number }>(`/api/library/graph?${filters}&limit=${GRAPH_LIMIT}`),
  });
  if (graph.isPending) return <p role="status">Loading graph…</p>;
  if (graph.isError) return <p role="alert">The graph could not be loaded.</p>;
  if (!graph.data.nodes.length) return <p className="text-faded">Nothing matches these filters.</p>;
  const item = graph.data.nodes.find((node) => node.id === selected);
  return (
    <>
      <div className="card overflow-hidden">
        <GraphCanvas data={graph.data} selected={selected} onSelect={setSelected} onOpen={(id) => void navigate({ to: '/item/$id', params: { id } })} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-faded">
        <span>{graph.data.nodes.length} of {graph.data.total} items shown</span>
        {item && <Link className="btn btn-sm" to="/item/$id" params={{ id: item.id }}>Open {item.title}</Link>}
        <details>
          <summary className="cursor-pointer">Items on this graph</summary>
          <ul className="mt-2 list-disc pl-5">
            {graph.data.nodes.map((node) => <li key={node.id}><Link className="text-lamp hover:underline" to="/item/$id" params={{ id: node.id }}>{node.title}</Link></li>)}
          </ul>
        </details>
      </div>
    </>
  );
}

function Snippet({ text }: { text: string }) {
  const parts = text.split(/(«[^»]*»)/g);
  return <>{parts.map((p, i) => (p.startsWith('«') ? <mark key={i}>{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}</>;
}

/** Search results: words and meaning, each with what matched. */
function SearchResults({ q, filters }: { q: string; filters: string }) {
  const res = useQuery({
    queryKey: ['search', q, filters],
    queryFn: () => api<{ hits: SearchHit[]; mode: string; ms: number }>(`/api/search?q=${encodeURIComponent(q)}&${filters}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      {res.data && (
        <p className="mb-3 text-[12.5px] text-faded" data-testid="search-meta">
          {res.data.hits.length} {res.data.hits.length === 1 ? 'result' : 'results'} in {res.data.ms} ms,{' '}
          {res.data.mode === 'hybrid' ? 'matching words and meaning' : 'matching words (meaning search is offline)'}
        </p>
      )}
      <ol className="flex flex-col border-t border-rule" data-testid="search-results">
        {res.data?.hits.map((h) => {
          const Icon = TYPE_ICON[h.item.type];
          return (
            <li key={h.item.id} className="border-b border-rule py-3.5">
              <Link to="/item/$id" params={{ id: h.item.id }} className="group block">
                <div className="flex items-baseline gap-2">
                  <Icon size={14} className="shrink-0 translate-y-0.5 text-faded" aria-hidden />
                  <span className="item-title font-serif text-[17px] group-hover:text-lamp">{h.item.title}</span>
                  <span className="ml-auto shrink-0 bg-paper-deep px-1.5 text-[11.5px] text-ink-soft" data-testid="match-field">
                    matched {MATCH_LABELS[h.field]}
                  </span>
                </div>
                {h.snippet && (
                  <p className="mt-1 pl-6 text-[14px] leading-relaxed text-ink-soft">
                    <Snippet text={h.snippet} />
                  </p>
                )}
              </Link>
            </li>
          );
        })}
      </ol>
      {res.isError && <p role="alert">Search failed. Try again.</p>}
      {res.data && res.data.hits.length === 0 && <p className="mt-4 font-serif text-[16px] text-faded">Nothing found. Try fewer or different words.</p>}
    </>
  );
}

export function LibraryPage() {
  const search = useSearch({ strict: false }) as LibrarySearch;
  const navigate = useNavigate();
  const [saved, setSaved] = useState(preferences);
  const view = VIEWS.find((option) => option.value === search.view)?.value ?? (search.view === 'grid' ? 'cards' : saved.view);
  const set = (patch: Partial<LibrarySearch>) => void navigate({ to: '/library', search: { ...search, ...patch }, replace: true });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<{ tags: Array<{ tag: string; count: number }> }>('/api/tags') });
  const kind = kindOf(search.type);
  const inbox = !!search.inbox;

  // The search box types freely and updates the URL after a short pause.
  const [q, setQ] = useState(search.q ?? '');
  useEffect(() => setQ(search.q ?? ''), [search.q]);
  useEffect(() => {
    const t = setTimeout(() => q.trim() !== (search.q ?? '') && set({ q: q.trim() || undefined }), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const searching = !!search.q;

  const params = new URLSearchParams({ status: inbox ? 'inbox' : 'library' });
  if (kind) params.set('type', kind.types.join(','));
  else params.set('exclude', 'project,collection');
  if (search.tag) params.set('tag', search.tag);
  const searchFilters = params.toString();
  params.set('sort', search.sort ?? 'created');
  const filters = params.toString();
  const list = useInfiniteQuery({
    queryKey: ['items', 'library', filters],
    enabled: view !== 'graph' && !searching,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ items: ItemSummary[]; total: number }>(`/api/items?${filters}&limit=${PAGE}&offset=${pageParam}`),
    getNextPageParam: (last, all) => all.length * PAGE < last.total ? all.length * PAGE : undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  return (
    <div className="library-page">
      <header className="mb-4">
        <h1 className="page-title">Library</h1>
        <p className="page-lede">
          {inbox ? 'Waiting in your inbox.' : 'Everything you kept.'} Search understands meaning, not just words.
          {!searching && total !== undefined && <span className="whitespace-nowrap"> {total} {total === 1 ? 'item' : 'items'}.</span>}
        </p>
      </header>
      <div className="card mb-4 flex items-center gap-3 px-4">
        <Search size={17} className="shrink-0 text-faded" aria-hidden />
        <input
          className="h-11 min-w-0 flex-1 bg-transparent font-serif text-[17px] focus:outline-none"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Words, ideas, half-remembered titles"
          aria-label="Search the library"
          data-testid="search-input"
        />
        {q && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => (setQ(''), set({ q: undefined }))} aria-label="Clear search">
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-2" aria-label="Library filters" role="group">
        <button type="button" className={`chip ${!kind ? 'chip-active' : ''}`} aria-pressed={!kind} onClick={() => set({ type: undefined })}>All</button>
        {KINDS.map((k) => (
          <button type="button" key={k.key} className={`chip ${kind?.key === k.key ? 'chip-active' : ''}`} aria-pressed={kind?.key === k.key} onClick={() => set({ type: kind?.key === k.key ? undefined : k.key })}>
            {k.label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-rule" aria-hidden />
        <button type="button" className={`chip ${inbox ? 'chip-active' : ''}`} aria-pressed={inbox} onClick={() => set({ inbox: inbox ? undefined : '1' })}>Inbox</button>
        <select className="chip" value={search.tag ?? ''} onChange={(event) => set({ tag: event.target.value || undefined })} aria-label="Tag">
          <option value="">Any tag</option>
          {tags.data?.tags.map((tag) => <option key={tag.tag} value={tag.tag}>#{tag.tag} ({tag.count})</option>)}
        </select>
        {!searching && view !== 'graph' && (
          <select className="chip ml-auto" value={search.sort ?? 'created'} onChange={(event) => set({ sort: event.target.value })} aria-label="Sort">
            <option value="created">Newest saved</option>
            <option value="updated">Recently changed</option>
            <option value="title">Title</option>
          </select>
        )}
      </div>
      {searching ? <SearchResults q={search.q!} filters={searchFilters} /> : view === 'graph' ? <LibraryGraph key={filters} filters={filters} /> : (
        <>
          {view === 'cards' ? (
            <div className="library-masonry" style={{ '--library-density': saved.size } as React.CSSProperties}>
              {items.map((item) => <GalleryCard key={item.id} item={item} />)}
            </div>
          ) : <div className="border-t border-rule">{items.map((item) => <ItemRow key={item.id} item={item} draggable />)}</div>}
          {list.isPending && <p role="status">Loading items…</p>}
          {list.isError && <p role="alert">The library could not be loaded.</p>}
          {list.isSuccess && items.length === 0 && <p className="text-faded">{inbox ? 'Nothing waiting in your inbox.' : 'Nothing matches these filters.'}</p>}
          {list.hasNextPage && (
            <button className="btn mx-auto mt-6 block" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>Show more</button>
          )}
        </>
      )}
      {!searching && (
        <div className="library-switcher" role="group" aria-label="Library view">
          {VIEWS.map(({ value, label, icon: Icon }) => (
            <button type="button" key={value} className="btn btn-sm" aria-pressed={value === view} onClick={() => {
              remember('view', value);
              setSaved((previous) => ({ ...previous, view: value }));
              set({ view: value });
            }}><Icon size={14} aria-hidden />{label}</button>
          ))}
          {view === 'cards' && (
            <label className="library-density">
              <span>Size</span>
              <input type="range" min={2} max={5} value={7 - saved.size} aria-label="Tile size" onChange={(event) => {
                const size = 7 - Number(event.target.value);
                remember('size', String(size));
                setSaved((previous) => ({ ...previous, size }));
              }} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
