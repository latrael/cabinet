import { useEffect, useRef } from 'react';
import { Maximize2, X } from 'lucide-react';
import { CalendarPanel } from '../days/CalendarPanel.tsx';
import { FoundList } from '../home/Found.tsx';
import { usePanelWidth } from '../lib/panel.ts';
import { useGo } from '../lib/go.tsx';
import { GraphPanel } from '../page/GraphPanel.tsx';
import { LinksPanel } from '../page/LinksPanel.tsx';
import { PagePanel } from '../page/PagePanel.tsx';
import { SearchPanel } from '../find/SearchPanel.tsx';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import { IconButton } from '../ui/ui.tsx';
import { closeBeside, type Beside } from './beside.ts';
import { TOOLS } from './Rail.tsx';

const SIZE = { key: 'cabinet.beside.width', initial: 320, min: 264, max: 720 };

function Body({ beside: { tool, ref } }: { beside: Beside }) {
  switch (tool) {
    case 'page':
      // Without a page: pick one.
      return ref ? <PagePanel key={ref} page={ref} /> : <SearchPanel how="beside" />;
    case 'graph':
      return <GraphPanel />;
    case 'links':
      return <LinksPanel />;
    case 'found':
      return <FoundList />;
    case 'calendar':
      return <CalendarPanel />;
    case 'search':
      return <SearchPanel />;
  }
}

/** A second sheet on the right: another page, or one of the tools. */
export function BesidePanel({ beside }: { beside: Beside }) {
  const go = useGo();
  const panel = useRef<HTMLElement>(null);
  const [width, setWidth] = usePanelWidth(SIZE);
  const { tool, ref } = beside;
  const title = ref ? '' : TOOLS.find((t) => t.tool === tool)!.label;
  // Opened from the keyboard or to type in: start there.
  useEffect(() => {
    if (!ref) panel.current?.querySelector<HTMLElement>('input')?.focus();
  }, [tool, ref]);
  return (
    <aside ref={panel} className="sh-beside" style={{ width }} aria-label={title || 'Page beside'} data-testid="beside" data-tool={tool}>
      <header>
        <h2>{title}</h2>
        {ref && <IconButton icon={Maximize2} label="Open in full" onClick={() => go(ref)} />}
        <IconButton icon={X} label="Close" onClick={closeBeside} />
      </header>
      <div className="sh-beside-body">
        <Body beside={beside} />
      </div>
      <ResizeEdge panel={panel} side="right" label="Resize what is beside" width={width} min={SIZE.min} max={SIZE.max} onResize={(r) => setWidth(r.width)} onReset={() => setWidth(SIZE.initial)} testId="beside-resize" />
    </aside>
  );
}
