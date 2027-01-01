// The frame of a panel beside the canvas area: a column with a resize edge facing it (pointer or
// arrow keys; the width is remembered per browser). On a narrow page it lies over the canvas.

import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react';
import { ResizeEdge } from '../../components/ResizeEdge.tsx';
import { clamp, type PanelSize } from '../../lib/panel.ts';

/** The canvas area keeps at least this much room beside the panel. */
const CANVAS_MIN = 360;

interface Props {
  side: 'left' | 'right';
  open: boolean;
  label: string;
  size: PanelSize;
  width: number;
  setWidth: (w: number) => void;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
  panelRef?: Ref<HTMLElement>;
  testId: string;
  children: ReactNode;
}

export function SidePanel({ side, open, label, size, width, setWidth, onKeyDown, panelRef, testId, children }: Props) {
  const el = useRef<HTMLElement | null>(null);
  const [shell, setShell] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));

  // The shell (the page beside the sidebar) bounds the width: the canvas keeps CANVAS_MIN.
  useLayoutEffect(() => {
    const parent = el.current?.parentElement;
    if (!parent) return;
    const on = () => setShell(parent.clientWidth);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(size.min, Math.min(size.max, shell - CANVAS_MIN));
  const shown = clamp(width, size.min, max);

  return (
    <aside
      ref={(node) => {
        el.current = node;
        if (typeof panelRef === 'function') panelRef(node);
        else if (panelRef) (panelRef as { current: HTMLElement | null }).current = node;
      }}
      className="cv-panel"
      data-side={side}
      hidden={!open}
      aria-label={label}
      style={{ width: shown }}
      data-testid={testId}
      onKeyDown={onKeyDown}
    >
      {children}
      <ResizeEdge
        panel={el}
        side={side}
        label={`Resize ${label.toLowerCase()}`}
        width={shown}
        min={size.min}
        max={max}
        onResize={(r) => setWidth(clamp(r.width, size.min, max))}
        onReset={() => setWidth(size.initial)}
        testId={`${testId}-resize`}
      />
    </aside>
  );
}
