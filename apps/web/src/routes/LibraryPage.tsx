import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { LayoutGrid, List, Search, Share2, X } from 'lucide-react';
import { groupField, type Kind } from '@cabinet/core/kinds';
import { MATCH_LABELS, type ItemType } from '@cabinet/core/types';
import { api, type ItemSummary, type SearchHit } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, RefLink, useGo } from '../lib/go.tsx';
import { host } from '../lib/meta.ts';
import { coverOf, pictureUrl } from '../lib/pictures.ts';
import { ItemRow } from '../components/ItemCard.tsx';
import { GraphCanvas, type GraphData } from '../components/GraphCanvas.tsx';
import { GraphItems, GraphPick } from '../components/GraphParts.tsx';
import { RightClick } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Button, Empty, IconButton, optionColor, Pill, Tile } from '../ui/ui.tsx';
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

/** What was saved, by type. `type` in the address holds a key (or, from old links, one item type). */
const SORTS: Array<{ key: string; label: string; types: ItemType[] }> = [
  { key: 'ideas', label: 'Notes', types: ['note', 'text', 'quote'] },
  { key: 'links', label: 'Links', types: ['link', 'article'] },
  { key: 'videos', label: 'Videos', types: ['video'] },
  { key: 'voice', label: 'Voice', types: ['audio'] },
  { key: 'pdfs', label: 'PDFs', types: ['pdf'] },
  { key: 'images', label: 'Images', types: ['image'] },
];
const sortOf = (type?: string) => (type ? SORTS.find((k) => k.key === type || (k.types as string[]).includes(type)) : undefined);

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
  try {
    localStorage.setItem(`cabinet:library-${key}`, value);
  } catch {
    // The choice still applies this session.
  }
}

function durationLabel(seconds: number) {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
}

/** `[[links]]` in an excerpt read as words. */
const plain = (text?: string) => text?.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, target: string, alias: string) => alias || target.replace(/-/g, ' '));

function GalleryCard({ item, kinds }: { item: ItemSummary; kinds: Kind[] }) {
  const info = itemInfo(item, kinds);
  const menu = useRefMenu()(info);
  const kind = info.kind!;
  const cover = coverOf(item, kind);
  const excerpt = plain(item.why ?? item.excerpt);
  const quote = item.type === 'quote' && excerpt ? `“${excerpt.replace(/^[>\s“"]+|[”"]+$/g, '')}”` : undefined;
  const source = item.site ?? host(item.url);
  const length = item.durationSeconds !== undefined ? durationLabel(item.durationSeconds) : item.pageCount !== undefined ? `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}` : undefined;
  const group = groupField(kind);
  const stage = group && item.fields?.[group.id];
  return (
    <RightClick entries={menu}>
      <article className="ui-card library-tile" data-item={item.slug} data-type={item.type}>
        <div className="library-line">
          <Tile icon={info.icon} color={info.color} />
          <span>{kind.name}</span>
          {source && <small>{source}</small>}
          {typeof stage === 'string' && stage ? <Pill name={stage} color={optionColor(group, stage)} size="sm" /> : length && <small className="library-length">{length}</small>}
        </div>
        <h3 className={quote ? 'library-quote' : undefined}>
          <RefLink to={info.ref} item={item} className="library-name">
            {quote ?? item.title}
          </RefLink>
        </h3>
        {quote ? <p className="library-credit">{item.title}</p> : excerpt && <p className="library-excerpt">{excerpt}</p>}
        {cover && <img className="library-picture" src={pictureUrl(cover, 600)} loading="lazy" alt="" draggable={false} onError={(event) => (event.currentTarget.hidden = true)} />}
      </article>
    </RightClick>
  );
}

function LibraryGraph({ filters }: { filters: string }) {
  const go = useGo();
  const [selected, setSelected] = useState<string>();
  const graph = useQuery({
    queryKey: ['items', 'library-graph', filters],
    queryFn: () => api<GraphData & { total: number }>(`/api/library/graph?${filters}&limit=${GRAPH_LIMIT}`),
  });
  if (graph.isPending) return <p role="status">Loading the graph…</p>;
  if (graph.isError) return <p role="alert">The graph could not be loaded.</p>;
  const { nodes, total } = graph.data;
  if (!nodes.length) return <Empty title="Nothing here">Try another filter.</Empty>;
  const item = nodes.find((node) => node.id === selected);
  return (
    <div className="library-graph">
      <GraphCanvas data={graph.data} height="fill" selected={selected} onSelect={setSelected} onOpen={(id) => go(`item:${id}`)} />
      <div className="gr-over">
        <GraphItems nodes={nodes} of={total} onPick={setSelected} />
        {item && <GraphPick item={item} />}
      </div>
    </div>
  );
}

function Snippet({ text }: { text: string }) {
  const parts = text.split(/(«[^»]*»)/g);
  return <>{parts.map((p, i) => (p.startsWith('«') ? <mark key={i}>{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}</>;
}

/** Search results: words and meaning, each with what matched. */
function SearchResults({ q, filters }: { q: string; filters: string }) {
  const kinds = useKinds();
  const res = useQuery({
    queryKey: ['search', q, filters],
    queryFn: () => api<{ hits: SearchHit[]; mode: string; ms: number }>(`/api/search?q=${encodeURIComponent(q)}&${filters}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      {res.data && (
        <p className="library-note" data-testid="search-meta">
          {res.data.hits.length} {res.data.hits.length === 1 ? 'result' : 'results'} in {res.data.ms} ms,{' '}
          {res.data.mode === 'hybrid' ? 'matching words and meaning' : 'matching words (meaning search is offline)'}
        </p>
      )}
      <ol data-testid="search-results">
        {res.data?.hits.map((h) => {
          const info = itemInfo(h.item, kinds);
          return (
            <li key={h.item.id}>
              <RefLink to={info.ref} item={h.item} className="library-hit">
                <Tile icon={info.icon} color={info.color} size="md" />
                <span className="library-hit-name">{h.item.title}</span>
                <small data-testid="match-field">matched {MATCH_LABELS[h.field]}</small>
                {h.snippet && (
                  <p>
                    <Snippet text={h.snippet} />
                  </p>
                )}
              </RefLink>
            </li>
          );
        })}
      </ol>
      {res.isError && <p role="alert">Search failed. Try again.</p>}
      {res.data && res.data.hits.length === 0 && <Empty title="Nothing found">Try fewer or different words.</Empty>}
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
  const kinds = useKinds();
  const only = sortOf(search.type);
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

  // ⌘F in the Mac app: on this page that is its own search.
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onFind = (e: Event) => {
      if (!field.current) return;
      e.preventDefault();
      field.current.focus();
      field.current.select();
    };
    window.addEventListener('cabinet:find', onFind);
    return () => window.removeEventListener('cabinet:find', onFind);
  }, []);

  const params = new URLSearchParams({ status: inbox ? 'inbox' : 'library' });
  if (only) params.set('type', only.types.join(','));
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
    getNextPageParam: (last, all) => (all.length * PAGE < last.total ? all.length * PAGE : undefined),
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;
  return (
    <div className="library-page">
      <header className="library-head">
        <div>
          <h1 className="page-title">Library</h1>
          <p>
            {inbox ? 'Waiting in your inbox.' : 'Everything you kept.'}
            {!searching && total !== undefined && ` ${total} ${total === 1 ? 'item' : 'items'}.`}
          </p>
        </div>
        <div className="ui-group library-search">
          <Search strokeWidth={1.8} aria-hidden />
          <input ref={field} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search words, or what it was about" aria-label="Search the library" data-testid="search-input" />
          {q && <IconButton icon={X} label="Clear search" onClick={() => (setQ(''), set({ q: undefined }), field.current?.focus())} />}
        </div>
      </header>
      <div className="library-bar" aria-label="Library filters" role="group">
        <div className="library-types">
          <button type="button" className="ui-vtab" aria-pressed={!only} onClick={() => set({ type: undefined })}>
            All
          </button>
          {SORTS.map((k) => (
            <button type="button" key={k.key} className="ui-vtab" aria-pressed={only?.key === k.key} onClick={() => set({ type: only?.key === k.key ? undefined : k.key })}>
              {k.label}
            </button>
          ))}
          <i aria-hidden />
          <button type="button" className="ui-vtab" aria-pressed={inbox} onClick={() => set({ inbox: inbox ? undefined : '1' })}>
            Inbox
          </button>
        </div>
        <select value={search.tag ?? ''} data-on={!!search.tag || undefined} onChange={(event) => set({ tag: event.target.value || undefined })} aria-label="Tag">
          <option value="">Any tag</option>
          {tags.data?.tags.map((tag) => (
            <option key={tag.tag} value={tag.tag}>
              #{tag.tag} ({tag.count})
            </option>
          ))}
        </select>
        {!searching && view !== 'graph' && (
          <select value={search.sort ?? 'created'} onChange={(event) => set({ sort: event.target.value })} aria-label="Sort">
            <option value="created">Newest saved</option>
            <option value="updated">Recently changed</option>
            <option value="title">Title</option>
          </select>
        )}
      </div>
      {searching ? (
        <SearchResults q={search.q!} filters={searchFilters} />
      ) : view === 'graph' ? (
        <LibraryGraph key={filters} filters={filters} />
      ) : (
        <>
          {view === 'cards' ? (
            <div className="library-masonry" style={{ '--library-density': saved.size } as CSSProperties}>
              {items.map((item) => (
                <GalleryCard key={item.id} item={item} kinds={kinds} />
              ))}
            </div>
          ) : (
            <div>
              {items.map((item) => (
                <ItemRow key={item.id} item={item} />
              ))}
            </div>
          )}
          {list.isPending && <p role="status">Loading items…</p>}
          {list.isError && <p role="alert">The library could not be loaded.</p>}
          {list.isSuccess && items.length === 0 && <Empty title={only || search.tag || inbox ? 'Nothing here' : 'Nothing saved yet'}>{inbox ? 'Nothing is waiting in your inbox.' : only || search.tag ? 'Try another filter.' : 'Links, pictures, files and notes you keep show up here.'}</Empty>}
          {list.hasNextPage && (
            <Button className="library-more" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
              Show more
            </Button>
          )}
        </>
      )}
      {!searching && (
        <div className="library-foot">
          <div className="library-switcher" role="group" aria-label="Library view">
            {VIEWS.map(({ value, label, icon: Icon }) => (
              <button
                type="button"
                key={value}
                aria-pressed={value === view}
                onClick={() => {
                  remember('view', value);
                  setSaved((previous) => ({ ...previous, view: value }));
                  set({ view: value });
                }}
              >
                <Icon strokeWidth={1.8} aria-hidden />
                {label}
              </button>
            ))}
            {view === 'cards' && (
              <label className="library-density">
                <span>Size</span>
                <input
                  type="range"
                  min={2}
                  max={5}
                  value={7 - saved.size}
                  aria-label="Tile size"
                  onChange={(event) => {
                    const size = 7 - Number(event.target.value);
                    remember('size', String(size));
                    setSaved((previous) => ({ ...previous, size }));
                  }}
                />
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
