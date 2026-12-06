import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { LayoutGrid, List, Share2 } from 'lucide-react';
import { api, thumbUrl, type ItemSummary } from '../lib/api.ts';
import { writeLibraryItemDrag } from '../lib/library-drag.ts';
import { host, SOURCE_FILTERS, TYPE_LABEL } from '../lib/meta.ts';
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
type LibrarySearch = { type?: string; tag?: string; collection?: string; view?: string; sort?: string };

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

export function LibraryPage() {
  const search = useSearch({ strict: false }) as LibrarySearch;
  const navigate = useNavigate();
  const [saved, setSaved] = useState(preferences);
  const view = VIEWS.find((option) => option.value === search.view)?.value ?? (search.view === 'grid' ? 'cards' : saved.view);
  const set = (patch: Partial<LibrarySearch>) => void navigate({ to: '/library', search: { ...search, ...patch }, replace: true });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<{ tags: Array<{ tag: string; count: number }> }>('/api/tags') });
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => api<{ collections: Array<{ name: string; count: number }> }>('/api/collections') });
  const params = new URLSearchParams({ status: 'inbox,library', sort: search.sort ?? 'created' });
  if (search.type) params.set('type', search.type);
  else params.set('exclude', 'project,collection');
  if (search.tag) params.set('tag', search.tag);
  if (search.collection) params.set('collection', search.collection);
  const filters = params.toString();
  const list = useInfiniteQuery({
    queryKey: ['items', 'library', filters],
    enabled: view !== 'graph',
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ items: ItemSummary[]; total: number }>(`/api/items?${filters}&limit=${PAGE}&offset=${pageParam}`),
    getNextPageParam: (last, all) => all.length * PAGE < last.total ? all.length * PAGE : undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  return (
    <div className="library-page">
      <header className="mb-5 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="font-serif text-[30px] leading-tight">Library</h1>
          {total !== undefined && <p className="text-[14px] text-faded">{total} {total === 1 ? 'item' : 'items'}</p>}
        </div>
        <select className="field !w-auto text-[13px]" value={search.sort ?? 'created'} onChange={(event) => set({ sort: event.target.value })} aria-label="Sort">
          <option value="created">Newest saved</option>
          <option value="updated">Recently changed</option>
          <option value="title">Title</option>
        </select>
      </header>
      <div className="mb-5 flex flex-wrap items-center gap-2" aria-label="Library filters" role="group">
        <button type="button" className={`chip ${!search.type ? 'chip-active' : ''}`} aria-pressed={!search.type} onClick={() => set({ type: undefined })}>Everything</button>
        {SOURCE_FILTERS.map((type) => (
          <button type="button" key={type} className={`chip ${search.type === type ? 'chip-active' : ''}`} aria-pressed={search.type === type} onClick={() => set({ type: search.type === type ? undefined : type })}>
            {TYPE_LABEL[type]}
          </button>
        ))}
        <select className="chip" value={search.tag ?? ''} onChange={(event) => set({ tag: event.target.value || undefined })} aria-label="Tag">
          <option value="">Any tag</option>
          {tags.data?.tags.map((tag) => <option key={tag.tag} value={tag.tag}>#{tag.tag} ({tag.count})</option>)}
        </select>
        <select className="chip" value={search.collection ?? ''} onChange={(event) => set({ collection: event.target.value || undefined })} aria-label="Collection">
          <option value="">Any collection</option>
          {collections.data?.collections.map((collection) => <option key={collection.name} value={collection.name}>{collection.name} ({collection.count})</option>)}
        </select>
      </div>
      {view === 'graph' ? <LibraryGraph key={filters} filters={filters} /> : (
        <>
          {view === 'cards' ? (
            <div className="library-masonry" style={{ '--library-density': saved.size } as React.CSSProperties}>
              {items.map((item) => <GalleryCard key={item.id} item={item} />)}
            </div>
          ) : <div className="border-t border-rule">{items.map((item) => <ItemRow key={item.id} item={item} draggable />)}</div>}
          {list.isPending && <p role="status">Loading items…</p>}
          {list.isError && <p role="alert">The library could not be loaded.</p>}
          {list.isSuccess && items.length === 0 && <p className="text-faded">Nothing matches these filters.</p>}
          {list.hasNextPage && (
            <button className="btn mx-auto mt-6 block" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>Show more</button>
          )}
        </>
      )}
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
    </div>
  );
}
