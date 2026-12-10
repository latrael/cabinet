import { memo } from 'react';
import type { CanvasGroupNode, CanvasNode } from '@cabinet/core/canvas';
import type { NodeRenderProps } from './index.tsx';

export function groupLabel(node: CanvasNode) {
  return `Group ${(node as CanvasGroupNode).label?.trim() || 'without a name'}`;
}

/** A dashed frame with its name on a tab. Cards whose centre is inside move with it. */
export const GroupFrame = memo(function GroupFrame({ node }: NodeRenderProps) {
  const label = (node as CanvasGroupNode).label?.trim();
  return (
    <div className="cv-group">
      <span className="cv-group-label">{label || 'Group'}</span>
    </div>
  );
});
