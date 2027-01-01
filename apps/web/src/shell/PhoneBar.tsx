import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CircleCheck, House, Library, Menu as MenuIcon } from 'lucide-react';
import { todayQuery } from '../lib/api.ts';
import { RefLink } from '../lib/go.tsx';

const PLACES = [
  { to: 'home', label: 'Home', icon: House },
  { to: 'today', label: 'Today', icon: CalendarDays },
  { to: 'tasks', label: 'Tasks', icon: CircleCheck },
  { to: 'library', label: 'Library', icon: Library },
];

/** Along the bottom on phones. "More" is the sidebar. */
export function PhoneBar({ more, onMore }: { more: boolean; onMore: () => void }) {
  const inbox = useQuery({ ...todayQuery, staleTime: 10_000, select: (d) => d.inboxCount }).data;
  return (
    <nav className="sh-phone" aria-label="Places" data-testid="tabbar">
      {PLACES.map(({ to, label, icon: Icon }) => (
        <RefLink key={to} to={to} draggable={false}>
          <Icon strokeWidth={1.8} aria-hidden />
          {label}
        </RefLink>
      ))}
      <button type="button" aria-label={inbox ? `More, ${inbox} in the inbox` : 'More'} aria-expanded={more} onClick={onMore}>
        <span>
          <MenuIcon strokeWidth={1.8} aria-hidden />
          {!!inbox && <i className="sh-dot" />}
        </span>
        More
      </button>
    </nav>
  );
}
