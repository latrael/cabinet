import { memo } from 'react';
import { Shapes } from 'lucide-react';
import type { CanvasNode } from '@cabinet/core/canvas';
import type { NodeRenderProps } from './index.tsx';

export function unknownCardLabel(node: CanvasNode) {
  return `Card of type ${node.type}`;
}

/** A node type Cabinet does not know (from another tool). Kept as it is and shown as a plain card. */
export const UnknownCard = memo(function UnknownCard({ node }: NodeRenderProps) {
  return (
    <div className="cv-card-body">
      <div className="cv-kicker">
        <Shapes size={13} aria-hidden /> <span className="cv-kicker-type">{node.type}</span>
      </div>
      <p className="cv-why">Made in another app. Cabinet keeps it as it is.</p>
    </div>
  );
});
