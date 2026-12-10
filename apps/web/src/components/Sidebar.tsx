import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import {
  FolderKanban,
  Frame,
  Home,
  Inbox,
  Library,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Shapes,
  Share2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api, canvasesQuery, thumbUrl, type ItemSummary } from '../lib/api.ts';
import { byRecent } from '../canvas/actions.ts';
import { acceptLibraryItemDrag, readLibraryItemDrag } from '../lib/library-drag.ts';
import { MOD } from '../lib/meta.ts';
import { openCanvasDialog, openCapture, openNewProject, setUi, useUi } from '../lib/store.ts';
import './sidebar.css';

/** Below this width the sidebar is a drawer behind a menu button. Keep in step with sidebar.css. */
const DRAWER_QUERY = '(max-width: 899px)';
/** Canvases listed in the sidebar before "All canvases". */
const SIDEBAR_CANVASES = 6;
const COLLAPSED_KEY = 'cabinet.sidebar.collapsed';

type SidebarProject = ItemSummary & { materialCount?: number };
interface SidebarCollection {
  name: string;
  count: number;
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(v: boolean) {
  try {
    if (v) localStorage.setItem(COLLAPSED_KEY, '1');
    else localStorage.removeItem(COLLAPSED_KEY);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

/** Counts for the sidebar badges. Shares the `counts` query with the rest of the app. */
function useCounts() {
  return useQuery({ queryKey: ['counts'], queryFn: () => api<{ counts: Record<string, number> }>('/api/home'), staleTime: 10_000 });
}

function NavItem({ to, icon: Icon, label, count, accent, exact }: { to: string; icon: LucideIcon; label: string; count?: number; accent?: boolean; exact?: boolean }) {
  return (
    <Link to={to} activeOptions={{ exact: !!exact, includeSearch: false }} className="sb-link" title={label}>
      <Icon className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />
      <span className="sb-label">{label}</span>
      {count !== undefined && count > 0 && (
        <span className={accent ? 'sb-count sb-count-accent' : 'sb-count'} aria-label={`${count} ${accent ? 'unread' : 'items'}`}>
          {count}
        </span>
      )}
    </Link>
  );
}

function Group({ label, to, action, children, testId }: { label: string; to: string; action?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <nav className="sb-group" aria-label={label} data-testid={testId}>
      <div className="sb-group-head">
        <Link to={to} activeOptions={{ exact: true }} className="sb-group-title">
          {label}
        </Link>
        {action}
      </div>
      <div className="sb-group-list">{children}</div>
    </nav>
  );
}

function ProjectLink({ project: p, current }: { project: SidebarProject; current: boolean }) {
  const paused = p.projectStatus === 'paused';
  const n = p.materialCount;
  return (
    <Link
      to="/item/$id"
      params={{ id: p.id }}
      className="sb-link sb-project"
      data-paused={paused || undefined}
      data-current={current || undefined}
      aria-current={current ? 'page' : undefined}
      data-project={p.slug}
      title={paused ? `${p.title} (paused)` : p.title}
    >
      <span className="sb-thumb" aria-hidden>
        {p.cover ? <img src={thumbUrl(p.cover, 64)} alt="" loading="lazy" /> : <FolderKanban size={12} strokeWidth={1.8} />}
      </span>
      <span className="sb-label">{p.title}</span>
      {paused ? (
        <span className="sb-count">paused</span>
      ) : (
        n !== undefined && n > 0 && <span className="sb-count" aria-label={`${n} ${n === 1 ? 'item' : 'items'}`}>{n}</span>
      )}
    </Link>
  );
}

function SidebarBody({ collapsed, onToggleCollapsed, drawer, onClose }: { collapsed: boolean; onToggleCollapsed: () => void; drawer: boolean; onClose: () => void }) {
  const counts = useCounts().data?.counts;
  const projects = useQuery({
    queryKey: ['items', 'projects', 'sidebar'],
    queryFn: () => api<{ items: SidebarProject[] }>('/api/items?type=project&sort=updated&limit=200&materialCount=1'),
  });
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => api<{ collections: SidebarCollection[] }>('/api/collections') });
  const canvases = useQuery(canvasesQuery);
  const recentCanvases = canvases.data ? byRecent(canvases.data) : [];
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeProjectId = useUi((s) => s.activeProject?.id);

  const openId = pathname.startsWith('/item/') ? decodeURIComponent(pathname.slice('/item/'.length).split('/')[0]) : null;
  const all = projects.data?.items ?? [];
  const listed = [...all.filter((p) => (p.projectStatus ?? 'active') === 'active'), ...all.filter((p) => p.projectStatus === 'paused')];
  const libraryCount = counts ? (counts.total ?? 0) - (counts.project ?? 0) - (counts.collection ?? 0) : undefined;

  return (
    <>
      <div className="sb-top">
        <Link to="/" className="sb-wordmark" aria-label="Cabinet, home" title="Home">
          <span className="sb-wordmark-full">Cabinet</span>
          <span className="sb-wordmark-short" aria-hidden>
            C
          </span>
        </Link>
        <button type="button" className="sb-save" onClick={() => openCapture({})} data-testid="new-capture" title="Save something">
          <Plus size={14} strokeWidth={2.2} aria-hidden />
          <span className="sb-label">Save</span>
        </button>
        {drawer && (
          <button type="button" className="sb-iconbtn" onClick={onClose} aria-label="Close menu">
            <X size={17} strokeWidth={1.8} aria-hidden />
          </button>
        )}
      </div>

      <button type="button" className="sb-search" onClick={() => setUi({ palette: true, paletteMode: 'search' })} data-testid="sidebar-search" title={`Search (${MOD} K)`}>
        <Search size={15} strokeWidth={2} aria-hidden />
        <span className="sb-label">Search</span>
        <kbd className="sb-kbd" aria-hidden>
          {MOD} K
        </kbd>
      </button>

      <div className="sb-scroll">
        <nav className="sb-group" aria-label="Main">
          <div className="sb-group-list">
            <NavItem to="/" icon={Home} label="Home" exact />
            <NavItem to="/inbox" icon={Inbox} label="Inbox" count={counts?.inbox} accent />
            <NavItem to="/library" icon={Library} label="Library" count={libraryCount} />
            <NavItem to="/chat" icon={MessageCircle} label="Ask" />
          </div>
        </nav>

        <Group
          label="Projects"
          to="/projects"
          testId="sidebar-projects"
          action={
            <button
              type="button"
              className="sb-add"
              onClick={() => openNewProject()}
              onDragOver={acceptLibraryItemDrag}
              onDrop={(e) => {
                if (!acceptLibraryItemDrag(e)) return;
                const item = readLibraryItemDrag(e.dataTransfer);
                if (item) openNewProject(item);
              }}
              aria-label="New project"
              title="New project"
              data-testid="sidebar-new-project"
            >
              <Plus size={14} strokeWidth={2} aria-hidden />
            </button>
          }
        >
          {listed.map((p) => (
            <ProjectLink key={p.id} project={p} current={openId === p.id || openId === p.slug || activeProjectId === p.id} />
          ))}
          {projects.isSuccess && listed.length === 0 && <span className="sb-empty">No projects yet</span>}
        </Group>

        <Group
          label="Canvases"
          to="/canvases"
          testId="sidebar-canvases"
          action={
            !collapsed && (
              <button type="button" className="sb-add" onClick={() => openCanvasDialog({ kind: 'new' })} aria-label="New canvas" title="New canvas" data-testid="sidebar-new-canvas">
                <Plus size={14} strokeWidth={2} aria-hidden />
              </button>
            )
          }
        >
          {collapsed ? (
            <NavItem to="/canvases" icon={Frame} label="Canvases" />
          ) : (
            <>
              {recentCanvases.slice(0, SIDEBAR_CANVASES).map((c) => (
                <Link key={c.slug} to="/canvases/$slug" params={{ slug: c.slug }} className="sb-link" title={c.name} data-canvas={c.slug}>
                  <Frame className="sb-icon" size={15} strokeWidth={1.8} aria-hidden />
                  <span className="sb-label">{c.name}</span>
                </Link>
              ))}
              {recentCanvases.length > SIDEBAR_CANVASES && (
                <Link to="/canvases" activeOptions={{ exact: true }} className="sb-link sb-more" data-testid="sidebar-all-canvases">
                  <span className="sb-label">All canvases</span>
                  <span className="sb-count">{recentCanvases.length}</span>
                </Link>
              )}
              {canvases.isSuccess && recentCanvases.length === 0 && <span className="sb-empty">No canvases yet</span>}
            </>
          )}
        </Group>

        <Group label="Collections" to="/collections" testId="sidebar-collections">
          {collections.data?.collections.map((c) => (
            <Link key={c.name} to="/collections/$name" params={{ name: c.name }} className="sb-link" title={c.name} data-collection={c.name}>
              <Shapes className="sb-icon" size={15} strokeWidth={1.8} aria-hidden />
              <span className="sb-label">{c.name}</span>
            </Link>
          ))}
          {collections.isSuccess && collections.data.collections.length === 0 && <span className="sb-empty">No collections yet</span>}
        </Group>
      </div>

      <div className="sb-footer">
        <nav className="sb-group-list" aria-label="More">
          <NavItem to="/graph" icon={Share2} label="Graph" />
          <NavItem to="/settings" icon={Settings} label="Settings" />
        </nav>
        {!drawer && (
          <button
            type="button"
            className="sb-link sb-collapse"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            data-testid="sidebar-collapse"
          >
            {collapsed ? <PanelLeftOpen className="sb-icon" size={16} strokeWidth={1.8} aria-hidden /> : <PanelLeftClose className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />}
            <span className="sb-label">Collapse</span>
          </button>
        )}
      </div>
    </>
  );
}

/**
 * The app's left sidebar. On wide screens it sits beside the page and can be
 * collapsed to a rail (remembered per browser). Below ~900px it becomes a
 * drawer opened from a slim top bar.
 */
export function Sidebar() {
  const drawer = useMediaQuery(DRAWER_QUERY);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const location = useRouterState({ select: (s) => s.location.href });
  const palette = useUi((s) => s.palette);
  const capture = useUi((s) => s.capture);

  const closeDrawer = () => {
    setOpen(false);
    menuBtn.current?.focus();
  };
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      writeCollapsed(!c);
      return !c;
    });

  // Close the drawer when the route changes, when it stops being a drawer,
  // or when the palette or capture sheet takes over.
  useEffect(() => setOpen(false), [location, drawer]);
  useEffect(() => {
    if (palette || capture) setOpen(false);
  }, [palette, capture]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        menuBtn.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const hidden = drawer && !open;
  return (
    <>
      <header className="sb-topbar">
        <button
          ref={menuBtn}
          type="button"
          className="sb-iconbtn"
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="app-sidebar"
          data-testid="sidebar-menu"
        >
          <Menu size={19} strokeWidth={1.8} aria-hidden />
        </button>
        <Link to="/" className="sb-wordmark" aria-label="Cabinet, home">
          Cabinet
        </Link>
        <button type="button" className="sb-iconbtn" onClick={() => setUi({ palette: true, paletteMode: 'search' })} aria-label="Search">
          <Search size={17} strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="sb-save sb-save-compact" onClick={() => openCapture({})} aria-label="Save something">
          <Plus size={15} strokeWidth={2.2} aria-hidden />
          Save
        </button>
      </header>
      {drawer && open && <div className="sb-backdrop" onClick={() => setOpen(false)} aria-hidden />}
      <aside
        id="app-sidebar"
        ref={panel}
        className="sidebar"
        data-testid="sidebar"
        data-collapsed={!drawer && collapsed ? '' : undefined}
        data-open={drawer && open ? '' : undefined}
        aria-label="Sidebar"
        inert={hidden || undefined}
      >
        <SidebarBody collapsed={!drawer && collapsed} onToggleCollapsed={toggleCollapsed} drawer={drawer} onClose={closeDrawer} />
      </aside>
    </>
  );
}
