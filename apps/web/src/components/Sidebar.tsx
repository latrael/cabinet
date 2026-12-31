import { useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Frame, Library, NotebookPen, PanelLeftClose, PanelLeftOpen, Search, Settings, Sun, UserRound, type LucideIcon } from 'lucide-react';
import { api, todayQuery } from '../lib/api.ts';
import { MOD, relTime } from '../lib/meta.ts';
import { useFoldable, useFoldKey } from '../lib/panel.ts';
import { isMacApp } from '../lib/platform.ts';
import { setUi } from '../lib/store.ts';
import { ResizeEdge } from './ResizeEdge.tsx';
import './sidebar.css';

/** Folded, it is as wide as its icons need; in the Mac app, as the window's buttons above them need. */
const SIZE = { key: 'cabinet.sidebar.width', openKey: 'cabinet.sidebar.open', initial: 220, min: 180, max: 340, folded: isMacApp() ? 76 : 56 };

/** The five places. The sidebar (desktop) and the tab bar (phone) both list them. */
const PLACES: Array<{ to: '/' | '/library' | '/notes' | '/canvases' | '/profile'; label: string; icon: LucideIcon; exact?: boolean; today?: boolean }> = [
  { to: '/', label: 'Today', icon: Sun, exact: true, today: true },
  { to: '/library', label: 'Library', icon: Library },
  { to: '/notes', label: 'Notes', icon: NotebookPen },
  { to: '/canvases', label: 'Canvas', icon: Frame },
  { to: '/profile', label: 'Profile', icon: UserRound },
];

/** How many things wait in Today. Shares the `today` query with the Today page. */
function useInboxCount(): number | undefined {
  return useQuery({ ...todayQuery, staleTime: 10_000, select: (d) => d.inboxCount }).data;
}

function useServerStatus() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api<{ ok: boolean }>('/api/health'),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: 0,
  });
  const lastCapture = useQuery({ ...todayQuery, staleTime: 10_000, select: (d) => d.lastCapture }).data;
  return { online: health.isError ? false : health.data?.ok ? true : null, lastCapture };
}

function Count({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <span className="sb-count" aria-label={`${n} new`} data-testid="today-count">
      {n}
    </span>
  );
}

/**
 * Left sidebar on desktop: Today, Library, Notes, Canvas, Profile, then Settings and the server status.
 * It folds to its icons with the button at the top, ⌘\, or by dragging its edge in.
 */
export function Sidebar() {
  const count = useInboxCount();
  const { online, lastCapture } = useServerStatus();
  const panel = useRef<HTMLElement>(null);
  const { open, setOpen, width, resize, reset } = useFoldable(SIZE);
  const fold = () => setOpen(!open);
  useFoldKey(false, fold);
  const FoldIcon = open ? PanelLeftClose : PanelLeftOpen;
  const server = `Home server · ${online === null ? 'checking' : online ? 'online' : 'offline'}`;
  const last = lastCapture ? `Last capture ${relTime(lastCapture)}` : 'No captures yet';
  return (
    <aside ref={panel} className="sidebar" data-folded={!open || undefined} style={{ width }} data-testid="sidebar" aria-label="Sidebar">
      <div className="sb-head">
        <Link to="/" className="sb-wordmark" aria-label="Cabinet, today">
          Cabinet
        </Link>
        {/* The mouse-down is stopped so the cursor stays where you are writing. */}
        <button
          type="button"
          className="sb-fold"
          onMouseDown={(e) => e.preventDefault()}
          onClick={fold}
          aria-expanded={open}
          aria-label={open ? 'Fold sidebar' : 'Open sidebar'}
          title={`${open ? 'Fold to icons' : 'Open sidebar'} (${MOD} \\)`}
        >
          <FoldIcon size={17} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <button type="button" className="sb-search" onClick={() => setUi({ palette: true, paletteMode: 'search' })} data-testid="sidebar-search" title={`Search (${MOD} K)`}>
        <Search size={15} strokeWidth={2} aria-hidden />
        <span className="sb-label">Search</span>
        <kbd className="sb-kbd" aria-hidden>
          {MOD} K
        </kbd>
      </button>
      <nav className="sb-nav" aria-label="Main">
        {PLACES.map(({ to, label, icon: Icon, exact, today }) => (
          <Link key={to} to={to} activeOptions={{ exact: !!exact, includeSearch: false }} className="sb-link" data-place={label.toLowerCase()} title={open ? undefined : label}>
            <Icon className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />
            <span className="sb-label">{label}</span>
            {today && <Count n={count} />}
          </Link>
        ))}
      </nav>
      <div className="sb-footer">
        <nav aria-label="More">
          <Link to="/settings" className="sb-link" data-place="settings" title={open ? undefined : 'Settings'}>
            <Settings className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />
            <span className="sb-label">Settings</span>
          </Link>
        </nav>
        <p className="sb-status" data-testid="server-status" title={open ? undefined : `${server}\n${last}`}>
          <span className="sb-dot" data-state={online === null ? 'unknown' : online ? 'online' : 'offline'} aria-hidden />
          <span className="sb-status-text">
            {server}
            <br />
            {last}
          </span>
        </p>
      </div>
      <ResizeEdge panel={panel} side="left" label="Resize sidebar" width={width} min={SIZE.folded} max={SIZE.max} onResize={resize} onReset={reset} onFold={fold} testId="sidebar-resize" />
    </aside>
  );
}

/** Bottom tab bar on phones: the same five places. */
export function TabBar() {
  const count = useInboxCount();
  return (
    <nav className="tabbar" aria-label="Places" data-testid="tabbar">
      {PLACES.map(({ to, label, icon: Icon, exact, today }) => (
        <Link key={to} to={to} activeOptions={{ exact: !!exact, includeSearch: false }} className="tabbar-link" data-place={label.toLowerCase()}>
          <span className="tabbar-icon">
            <Icon size={20} strokeWidth={1.8} aria-hidden />
            {today && !!count && <span className="tabbar-badge" aria-label={`${count} new`}>{count > 99 ? '99+' : count}</span>}
          </span>
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Phone header: the wordmark, search and settings (the tab bar has no room for them). */
export function PhoneHeader() {
  return (
    <header className="phone-header">
      <Link to="/" className="sb-wordmark" aria-label="Cabinet, today">
        Cabinet
      </Link>
      <button type="button" className="sb-iconbtn" onClick={() => setUi({ palette: true, paletteMode: 'search' })} aria-label="Search">
        <Search size={18} strokeWidth={1.8} aria-hidden />
      </button>
      <Link to="/settings" className="sb-iconbtn" aria-label="Settings">
        <Settings size={18} strokeWidth={1.8} aria-hidden />
      </Link>
    </header>
  );
}
