import { CalendarDays, Columns2, Link2, PanelRight, Plus, Search, Sparkles, Waypoints, type LucideIcon } from 'lucide-react';
import { useFinds } from '../home/Found.tsx';
import { Menu } from '../ui/menus.tsx';
import { useNewMenu } from '../ui/refmenu.tsx';
import { IconButton } from '../ui/ui.tsx';
import { toggleTool, useBeside, type Tool } from './beside.ts';

export const TOOLS: Array<{ tool: Tool; label: string; icon: LucideIcon }> = [
  { tool: 'page', label: 'Open a page beside', icon: Columns2 },
  { tool: 'graph', label: 'Connections', icon: Waypoints },
  { tool: 'links', label: 'What links here', icon: Link2 },
  { tool: 'found', label: 'Found overnight', icon: Sparkles },
  { tool: 'calendar', label: 'Calendar', icon: CalendarDays },
  { tool: 'search', label: 'Search beside', icon: Search },
];

/** The tools down the right edge. Each opens beside the page. */
export function Rail({ onHide }: { onHide: () => void }) {
  const beside = useBeside();
  const news = useNewMenu();
  const finds = useFinds().length;
  return (
    <nav className="sh-rail" aria-label="Tools" data-testid="rail">
      <IconButton icon={PanelRight} label="Hide tools" title="" onClick={onHide} />
      {TOOLS.map(({ tool, label, icon }) => (
        <IconButton key={tool} icon={icon} label={label} title="" on={beside?.tool === tool} data-tool={tool} onClick={() => toggleTool(tool)}>
          {tool === 'found' && finds > 0 && <i className="sh-dot" />}
        </IconButton>
      ))}
      <Menu entries={news} align="end">
        <IconButton icon={Plus} label="New" title="" />
      </Menu>
    </nav>
  );
}
