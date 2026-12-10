import type { ReactNode } from 'react';
import { HANDLES, type Box } from './geometry.ts';

interface Props {
  /** Screen box of the single selected node, when it can be resized. */
  handlesFor: { id: string; box: Box } | null;
  /** Screen box of the marquee being dragged. */
  marquee: Box | null;
  /** Extra screen-space decorations for the selected node (connection dots, #35). */
  children?: ReactNode;
}

/**
 * Screen-space layer above the cards: the eight resize handles of a single selected card and
 * the marquee. Handles keep their size at every zoom. Pointer events reach the viewport's
 * gesture handler through `data-handle`.
 */
export function SelectionOverlay({ handlesFor, marquee, children }: Props) {
  return (
    <div className="cv-overlay" aria-hidden>
      {handlesFor && (
        <div className="cv-handles" style={{ left: handlesFor.box.x, top: handlesFor.box.y, width: handlesFor.box.width, height: handlesFor.box.height }}>
          {HANDLES.map((h) => (
            <span key={h} className="cv-handle" data-handle={h} data-node={handlesFor.id} />
          ))}
          {children}
        </div>
      )}
      {marquee && <div className="cv-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />}
    </div>
  );
}
