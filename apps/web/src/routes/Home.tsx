import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FolderKanban, Plus, Search } from 'lucide-react';
import { DEFAULT_CANVAS_NAME } from '@cabinet/core/canvas';
import { api, canvasesQuery, projectPreviewsQuery, thumbUrl, type CanvasSummary, type ItemSummary, type ProjectWithPreview, type SearchHit } from '../lib/api.ts';
import { longDate, MOD, TYPE_ICON, TYPE_LABEL } from '../lib/meta.ts';
import { openCapture, openNewProject } from '../lib/store.ts';
import { ItemCard } from '../components/ItemCard.tsx';
import { isUrl } from '../components/CaptureSheet.tsx';
import { byRecent } from '../canvas/actions.ts';
import { CanvasTilePreview } from '../canvas/CanvasTilePreview.tsx';
import { canvasMeta } from '../canvas/format.ts';
import '../canvas/canvases-list.css';
import './home-projects.css';

interface HomeData {
  counts: Record<string, number>;
  revisit: ItemSummary[];
  /** Recently opened items. Absent on servers started before this was added. */
  resume?: ItemSummary[];
}

export function HomePage() {
  const home = useQuery({ queryKey: ['home'], queryFn: () => api<HomeData>('/api/home') });
  const projectQuery = useQuery(projectPreviewsQuery);
  const d = home.data;
  const inbox = d?.counts.inbox ?? 0;
  const active = (projectQuery.data?.items ?? []).filter((p) => (p.projectStatus ?? 'active') === 'active').slice(0, 8);
  const resume = d?.resume ?? [];
  return (
    <div>
      <div className="mx-auto max-w-[760px] pt-4 pb-12 md:pt-8 md:pb-14">
        <SearchBar />
        {d && inbox > 0 && (
          <Link to="/inbox" className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-ink-soft hover:text-lamp" data-testid="inbox-count">
            <span className="font-bold text-lamp tabular-nums">{inbox}</span>
            {inbox === 1 ? 'item is waiting in your inbox' : 'items are waiting in your inbox'}
            <ArrowRight size={13} aria-hidden />
          </Link>
        )}
      </div>

      <section aria-labelledby="continue" className="mb-10">
        <div className="section-title flex items-baseline justify-between gap-3">
          <h2 id="continue" className="[font:inherit] tracking-[inherit]">Continue</h2>
          <div className="flex flex-wrap justify-end gap-x-4 gap-y-2 text-[12px] font-medium tracking-normal normal-case">
            <button className="inline-flex items-center gap-1 text-ink-soft hover:text-lamp" onClick={() => openNewProject()}>
              <Plus size={12} aria-hidden /> New project
            </button>
            <Link to="/projects" className="text-ink-soft hover:text-lamp">All projects</Link>
          </div>
        </div>
        {projectQuery.isSuccess && active.length === 0 && <p className="mt-4 text-[14px] text-faded">No active projects.</p>}
        {projectQuery.isError && <p role="status" className="mt-4 text-[14px] text-alert">Projects could not be loaded.</p>}
        {active.length > 0 && <div className="home-continue-grid">{active.map((p) => <ContinueCard key={p.id} project={p} />)}</div>}
      </section>

      <RecentCanvases />

      <section aria-labelledby="revisit" className="mb-10">
        <h2 id="revisit" className="section-title">Revisit</h2>
        {home.isError && <p role="status" className="mt-4 text-[14px] text-alert">Revisit picks could not be loaded.</p>}
        {d?.revisit.length === 0 && <p className="mt-4 text-[14px] text-faded">No saved items to revisit yet.</p>}
        {!!d?.revisit.length && (
          <ul className="home-revisit-list">
            {d.revisit.map((item) => (
              <li key={item.id}>
                <Link to="/item/$id" params={{ id: item.id }} className="home-revisit-row" data-item={item.slug}>
                  <span className="kicker">{TYPE_LABEL[item.type]}</span>
                  <span className="min-w-0">
                    <span className="home-revisit-title block font-serif text-[20px] leading-tight">{item.title}</span>
                    {item.why && <span className="mt-1 block font-serif text-[15px] text-ink-soft italic">{item.why}</span>}
                  </span>
                  <time dateTime={item.created} className="text-[12px] text-faded">{longDate(item.created)}</time>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {resume.length > 0 && (
        <section aria-labelledby="recently-opened">
          <h2 id="recently-opened" className="section-title">Recently opened</h2>
          <div className="item-grid">
            {resume.map((i) => <ItemCard key={i.id} item={i} compact />)}
          </div>
        </section>
      )}
    </div>
  );
}

/** How many canvases Home shows. */
const HOME_CANVASES = 3;

/** Nothing worth showing yet: no canvases, or only the empty "Main" every library starts with. */
function onlyEmptyMain(list: CanvasSummary[]): boolean {
  return list.length === 0 || (list.length === 1 && list[0].nodeCount === 0 && list[0].name === DEFAULT_CANVAS_NAME);
}

/** The most recently edited canvases, as schematic tiles. Each opens at its remembered camera. */
function RecentCanvases() {
  const q = useQuery(canvasesQuery);
  if (!q.data || onlyEmptyMain(q.data)) return null;
  const recent = byRecent(q.data).slice(0, HOME_CANVASES);
  return (
    <section aria-labelledby="home-canvases" className="mb-10" data-testid="home-canvases">
      <div className="section-title flex items-baseline justify-between gap-3">
        <h2 id="home-canvases" className="[font:inherit] tracking-[inherit]">Canvases</h2>
        <Link to="/canvases" className="text-[12px] font-medium tracking-normal normal-case text-ink-soft hover:text-lamp">All canvases</Link>
      </div>
      <ul className="home-canvas-grid">
        {recent.map((c) => (
          <li key={c.slug} className="cv-tile" data-canvas={c.slug}>
            <Link to="/canvases/$slug" params={{ slug: c.slug }} className="cv-tile-link">
              <CanvasTilePreview preview={c.preview} />
              <span className="cv-tile-name">{c.name}</span>
              <span className="cv-tile-meta">{canvasMeta(c)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ContinueCard({ project: p }: { project: ProjectWithPreview }) {
  const { entries, checklist, nextStep } = p.preview;
  const cover = p.cover ?? entries.find((entry) => entry.cover)?.cover;
  const progress = checklist.total > 0 ? `${checklist.done} of ${checklist.total} done` : null;
  return (
    <Link to="/item/$id" params={{ id: p.id }} className="home-continue-card" data-item={p.slug}>
      <div className="home-continue-cover" aria-hidden="true">
        <FolderKanban size={22} strokeWidth={1.5} />
        {cover && <img src={thumbUrl(cover, 240)} alt="" loading="lazy" onError={(e) => { e.currentTarget.hidden = true; }} />}
      </div>
      <div className="min-w-0">
        <h3 className="home-continue-title font-serif text-[21px] leading-tight">{p.title}</h3>
        {nextStep ? (
          <p className="mt-1 line-clamp-2 font-serif text-[16px] leading-snug text-ink-soft italic">
            <span className="sr-only">{nextStep.kind === 'question' ? 'Open question' : 'Next checklist item'} </span>
            {nextStep.text}
          </p>
        ) : (
          <p className="mt-1 text-[13px] text-faded">No next step recorded</p>
        )}
        {progress && <p className="mt-2 text-[11.5px] text-ink-soft tabular-nums">{progress}</p>}
      </div>
    </Link>
  );
}

/** One bar for both jobs: type to search the library, paste or drop to save something new. */
function SearchBar() {
  const navigate = useNavigate();
  const [v, setV] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(-1);
  const [open, setOpen] = useState(false);
  const text = v.trim();
  const url = isUrl(text);

  useEffect(() => {
    const t = setTimeout(() => setQ(text), 180);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => setSel(-1), [q]);

  const res = useQuery({
    queryKey: ['search', 'home-bar', q],
    enabled: q.length >= 2 && !isUrl(q),
    queryFn: () => api<{ hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}&limit=6`),
    placeholderData: (p) => p,
  });
  const hits = text.length >= 2 && !url ? (res.data?.hits ?? []) : [];

  const save = () => {
    setV('');
    if (!text) openCapture({});
    else if (url) openCapture({ url: text });
    else openCapture({ text });
  };
  const seeAll = () => void navigate({ to: '/search', search: { q: text } as any });
  // Rows below the bar, in order: each hit, then "all results", then "save".
  const rows = text && !url ? hits.length + 2 : 0;
  const run = (i: number) => {
    if (i < hits.length) void navigate({ to: '/item/$id', params: { id: hits[i].item.id } });
    else if (i === hits.length) seeAll();
    else save();
  };
  const showPanel = open && rows > 0;

  return (
    <div
      className="relative"
      data-dropzone=""
      onDrop={(e) => {
        const files = [...e.dataTransfer.files];
        if (files.length) {
          e.preventDefault();
          openCapture({ files });
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      <div className="flex items-center gap-3 border-b-2 border-ink pb-2 focus-within:border-lamp">
        <Search size={22} strokeWidth={1.6} className="shrink-0 text-faded" aria-hidden />
        <input
          className="min-w-0 flex-1 bg-transparent font-serif text-[24px] leading-tight text-ink placeholder:text-faded focus:outline-none md:text-[30px]"
          placeholder="Search, or paste a link to save it"
          value={v}
          onChange={(e) => {
            setV(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (!text || url || e.metaKey || e.ctrlKey) save();
              else if (sel >= 0) run(sel);
              else seeAll();
            } else if (e.key === 'ArrowDown' && rows) {
              e.preventDefault();
              setSel((s) => (s + 1) % rows);
            } else if (e.key === 'ArrowUp' && rows) {
              e.preventDefault();
              setSel((s) => (s <= 0 ? rows - 1 : s - 1));
            } else if (e.key === 'Escape') {
              setV('');
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              openCapture({ files });
              return;
            }
            const pasted = e.clipboardData.getData('text/plain');
            if (isUrl(pasted)) {
              e.preventDefault();
              openCapture({ url: pasted.trim() });
            }
          }}
          aria-label="Search or save"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="home-bar-results"
          data-testid="paste-strip"
        />
      </div>
      <p className="mt-2 text-[12px] text-faded">
        {url ? 'Press Enter to save this link.' : `Type to search. Paste a link, drop a file, or press ${MOD} Enter to save what you typed.`}
      </p>

      {showPanel && (
        <ul id="home-bar-results" role="listbox" className="card absolute inset-x-0 top-[calc(100%-22px)] z-20 py-1 shadow-[var(--shadow-lift)]" data-testid="home-bar-results">
          {hits.map((h, i) => {
            const Icon = TYPE_ICON[h.item.type];
            return (
              <Row key={h.item.id} active={sel === i} onHover={() => setSel(i)} onRun={() => run(i)}>
                <Icon size={14} strokeWidth={1.7} className="shrink-0 text-faded" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-serif text-[16px]">{h.item.title}</span>
                <span className="kicker shrink-0">{TYPE_LABEL[h.item.type]}</span>
              </Row>
            );
          })}
          {hits.length === 0 && res.isSuccess && q === text && <li className="px-4 py-2 text-[13px] text-faded">Nothing in your library matches “{text}”.</li>}
          <Row active={sel === hits.length} onHover={() => setSel(hits.length)} onRun={seeAll} divider>
            <Search size={14} strokeWidth={1.7} className="shrink-0 text-faded" aria-hidden />
            <span className="flex-1 text-[13.5px]">See all results</span>
            <span className="kbd">Enter</span>
          </Row>
          <Row active={sel === hits.length + 1} onHover={() => setSel(hits.length + 1)} onRun={save}>
            <Plus size={14} strokeWidth={1.7} className="shrink-0 text-faded" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[13.5px]">Save “{text}” as a note</span>
            <span className="kbd">{MOD} Enter</span>
          </Row>
        </ul>
      )}
    </div>
  );
}

function Row({ active, divider, onHover, onRun, children }: { active: boolean; divider?: boolean; onHover: () => void; onRun: () => void; children: React.ReactNode }) {
  return (
    <li role="option" aria-selected={active} className={divider ? 'mt-1 border-t border-rule pt-1' : ''}>
      <button
        type="button"
        className={`flex w-full items-center gap-3 px-4 py-2 text-left ${active ? 'bg-paper-deep' : ''}`}
        onMouseEnter={onHover}
        // mousedown, not click: the input's blur would close the list first
        onMouseDown={(e) => {
          e.preventDefault();
          onRun();
        }}
      >
        {children}
      </button>
    </li>
  );
}
