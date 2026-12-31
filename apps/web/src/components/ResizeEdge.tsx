import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { Resize } from '../lib/panel.ts';
import './resize-edge.css';

interface Props {
  /** The panel it resizes. */
  panel: RefObject<HTMLElement | null>;
  /** Which side of the page the panel is on; the edge is on its other side. */
  side: 'left' | 'right';
  label: string;
  width: number;
  min: number;
  max: number;
  onResize: (r: Resize) => void;
  onReset: () => void;
  /** For panels that fold: Enter folds and opens. */
  onFold?: () => void;
  /** Gone, unless it is being dragged. */
  hidden?: boolean;
  testId: string;
}

/** The edge of a panel, to drag or to move with the arrow keys. */
export function ResizeEdge({ panel, side, label, width, min, max, onResize, onReset, onFold, hidden, testId }: Props) {
  const drag = useRef<{ x: number; from: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const sign = side === 'left' ? 1 : -1;

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, from: panel.current?.getBoundingClientRect().width ?? width, id: e.pointerId };
    setDragging(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    onResize({ width: d.from + sign * (e.clientX - d.x), from: d.from, by: 'drag' });
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = sign * (e.shiftKey ? 64 : 16);
    const to = { ArrowRight: width + step, ArrowLeft: width - step, Home: min, End: max }[e.key];
    if (to !== undefined) onResize({ width: to, from: width, by: 'key' });
    else if (e.key === 'Enter' && onFold) onFold();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      className="resize-edge"
      data-side={side}
      data-dragging={dragging || undefined}
      hidden={hidden && !dragging}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-testid={testId}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={onReset}
      onKeyDown={onKey}
    />
  );
}
