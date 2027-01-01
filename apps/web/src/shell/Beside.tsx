import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Maximize2, X } from 'lucide-react';
import { CalendarPanel } from '../days/CalendarPanel.tsx';
import { FoundList } from '../home/Found.tsx';
import { usePanelWidth } from '../lib/panel.ts';
import { LinksStayBeside, useGo, useHere } from '../lib/go.tsx';
import { GraphPanel } from '../page/GraphPanel.tsx';
import { LinksPanel } from '../page/LinksPanel.tsx';
import { PagePanel } from '../page/PagePanel.tsx';
import { SearchPanel } from '../find/SearchPanel.tsx';
import { ResizeEdge } from '../components/ResizeEdge.tsx';
import { IconButton } from '../ui/ui.tsx';
import { backBeside, closeBeside, type Beside } from './beside.ts';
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
  const onCanvas = !!useHere()?.startsWith('canvas:');
  const panel = useRef<HTMLElement>(null);
  const [width, setWidth] = usePanelWidth(SIZE);
  const { tool, ref, trail } = beside;
  const title = ref ? '' : TOOLS.find((t) => t.tool === tool)!.label;
  // It has the keyboard once it opens: a tool in the field to type in, a page to scroll and read.
  useEffect(() => {
    const el = panel.current;
    if (!ref) el?.querySelector<HTMLElement>('input')?.focus();
    else if (!el?.contains(document.activeElement)) el?.focus({ preventScroll: true });
  }, [tool, ref]);
  // When it closes, what had the keyboard before gets it back.
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const el = panel.current;
    return () => {
      if (from?.isConnected && (document.activeElement === document.body || el?.contains(document.activeElement))) from.focus({ preventScroll: true });
    };
  }, [from]);
  /** Escape leaves the field it is pressed in, and then closes. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const at = e.target as HTMLElement;
    if (e.key !== 'Escape' || e.defaultPrevented || !e.currentTarget.contains(at) || at.closest('[role="dialog"], [role="menu"]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (at.isContentEditable || at.matches('input, textarea')) panel.current?.focus({ preventScroll: true });
    else closeBeside();
  };
  return (
    <aside ref={panel} className="sh-beside" style={{ width }} tabIndex={-1} aria-label={title || 'Page beside'} data-testid="beside" data-tool={tool} data-ref={ref} onKeyDown={onKeyDown}>
      <header>
        {!!trail?.length && <IconButton icon={ArrowLeft} label="Back" onClick={backBeside} />}
        <h2>{title}</h2>
        {ref && <IconButton icon={Maximize2} label="Open in full" onClick={() => go(ref)} />}
        <IconButton icon={X} label="Close" onClick={closeBeside} />
      </header>
      <div className="sh-beside-body">
        <LinksStayBeside value={onCanvas && tool === 'page'}>
          <Body beside={beside} />
        </LinksStayBeside>
      </div>
      <ResizeEdge panel={panel} side="right" label="Resize what is beside" width={width} min={SIZE.min} max={SIZE.max} onResize={(r) => setWidth(r.width)} onReset={() => setWidth(SIZE.initial)} testId="beside-resize" />
    </aside>
  );
}
