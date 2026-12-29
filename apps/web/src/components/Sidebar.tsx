import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Frame, Library, NotebookPen, Search, Settings, Sun, UserRound, type LucideIcon } from 'lucide-react';
import { api, todayQuery } from '../lib/api.ts';
import { MOD, relTime } from '../lib/meta.ts';
import { setUi } from '../lib/store.ts';
import './sidebar.css';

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

/** Left sidebar on desktop: Today, Library, Notes, Canvas, Profile, then Settings and the server status. */
export function Sidebar() {
  const count = useInboxCount();
  const { online, lastCapture } = useServerStatus();
  return (
    <aside className="sidebar" data-testid="sidebar" aria-label="Sidebar">
      <Link to="/" className="sb-wordmark" aria-label="Cabinet, today">
        Cabinet
      </Link>
      <button type="button" className="sb-search" onClick={() => setUi({ palette: true, paletteMode: 'search' })} data-testid="sidebar-search" title={`Search (${MOD} K)`}>
        <Search size={15} strokeWidth={2} aria-hidden />
        <span className="sb-label">Search</span>
        <kbd className="sb-kbd" aria-hidden>
          {MOD} K
        </kbd>
      </button>
      <nav className="sb-nav" aria-label="Main">
        {PLACES.map(({ to, label, icon: Icon, exact, today }) => (
          <Link key={to} to={to} activeOptions={{ exact: !!exact, includeSearch: false }} className="sb-link" data-place={label.toLowerCase()}>
            <Icon className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />
            <span className="sb-label">{label}</span>
            {today && <Count n={count} />}
          </Link>
        ))}
      </nav>
      <div className="sb-footer">
        <nav aria-label="More">
          <Link to="/settings" className="sb-link" data-place="settings">
            <Settings className="sb-icon" size={16} strokeWidth={1.8} aria-hidden />
            <span className="sb-label">Settings</span>
          </Link>
        </nav>
        <p className="sb-status" data-testid="server-status">
          <span className="sb-dot" data-state={online === null ? 'unknown' : online ? 'online' : 'offline'} aria-hidden />
          Home server · {online === null ? 'checking' : online ? 'online' : 'offline'}
          <br />
          {lastCapture ? `Last capture ${relTime(lastCapture)}` : 'No captures yet'}
        </p>
      </div>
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
