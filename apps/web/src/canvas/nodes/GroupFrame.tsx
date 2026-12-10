import { memo, useLayoutEffect, useRef, useState } from 'react';
import type { CanvasGroupNode, CanvasNode } from '@cabinet/core/canvas';
import { useNodeEvents } from '../NodeView.tsx';
import type { NodeRenderProps } from './index.tsx';

export function groupLabel(node: CanvasNode) {
  return `Group ${(node as CanvasGroupNode).label?.trim() || 'without a name'}`;
}

/**
 * A dashed frame with its name on a tab. Cards whose centre is inside move with it. Only the
 * tab picks the group up; double-click it (or press Enter) to rename the group in place.
 */
export const GroupFrame = memo(function GroupFrame({ node, editing }: NodeRenderProps) {
  const label = (node as CanvasGroupNode).label?.trim() ?? '';
  return (
    <div className="cv-group">
      {editing ? <LabelEditor id={node.id} initial={label} /> : <span className="cv-group-label">{label || 'Group'}</span>}
    </div>
  );
});

function LabelEditor({ id, initial }: { id: string; initial: string }) {
  const events = useNodeEvents();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, []);
  const finish = (next: string) => {
    if (done.current) return;
    done.current = true;
    events.finishEditing(id, next);
  };
  return (
    <input
      ref={ref}
      className="cv-group-label cv-group-input"
      value={value}
      aria-label="Group name"
      size={Math.max(6, value.length + 1)}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(initial);
        }
      }}
      onBlur={() => finish(value)}
    />
  );
}
