import { useLayoutEffect, useRef, useState } from 'react';
import type { Box } from './geometry.ts';
import { SELECTION_ACTIONS, type SelectionAction, type SelectionContext } from './selection-actions.tsx';

const GAP = 8;
const EDGE = 12;
/** Keep clear of the toolbar and name chip at the top. */
const TOP_RESERVED = 72;

interface Props {
  /** The selection's bounding box in viewport (screen) pixels. */
  box: Box;
  viewport: { width: number; height: number };
  ctx: SelectionContext;
  actions?: SelectionAction[];
}

/** Floats 8px above the selection's bounding box and follows it (below it when there is no room). */
export function SelectionBar({ box, viewport, ctx, actions = SELECTION_ACTIONS }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 44 });
  const shown = actions.filter((a) => a.when(ctx));
  const key = shown.map((a) => a.id).join();
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setSize({ width: el.offsetWidth, height: el.offsetHeight });
  }, [key]);
  if (!shown.length) return null;

  const above = box.y - GAP - size.height;
  const top = above >= TOP_RESERVED || box.y + box.height + GAP + size.height > viewport.height - EDGE ? Math.max(EDGE, above) : box.y + box.height + GAP;
  const centre = box.x + box.width / 2;
  const left = Math.min(Math.max(EDGE, centre - size.width / 2), Math.max(EDGE, viewport.width - EDGE - size.width));
  return (
    <div ref={ref} className="cv-float cv-selection-bar" role="toolbar" aria-label="Selection" data-canvas-control style={{ left, top }}>
      {shown.map((a, i) => {
        const Icon = a.icon;
        return (
          <span key={a.id} className="contents">
            {a.divider && i > 0 && <span className="cv-divider" aria-hidden />}
            <button type="button" className="cv-bar-btn" data-tone={a.tone} data-action={a.id} onClick={() => a.run(ctx)}>
              <Icon size={16} strokeWidth={1.8} aria-hidden /> {a.label}
            </button>
          </span>
        );
      })}
    </div>
  );
}
