import { memo } from 'react';
import { Shapes } from 'lucide-react';
import type { CanvasNode } from '@cabinet/core/canvas';
import type { NodeRenderProps } from './index.tsx';

export function unknownCardLabel(node: CanvasNode) {
  return `Card of type ${node.type}`;
}

/** The most telling text an unknown node carries (`text`, `label`, `title`, `name`, `url`, `file`), if any. */
export function unknownNodeText(node: CanvasNode): string | undefined {
  for (const key of ['text', 'label', 'title', 'name', 'url', 'file']) {
    const v = node[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * A node type Cabinet does not know (another tool, or a newer JSON Canvas). Shown as a plain
 * card with whatever text it carries; its data is kept exactly as it was when the canvas is saved.
 */
export const UnknownCard = memo(function UnknownCard({ node }: NodeRenderProps) {
  const text = unknownNodeText(node);
  return (
    <div className="cv-card-body">
      <div className="cv-kicker">
        <Shapes size={13} strokeWidth={1.8} aria-hidden /> <span className="cv-kicker-type">{node.type || 'Unknown'}</span>
      </div>
      {text && <div className="cv-title cv-unknown-text">{text}</div>}
      <p className="cv-why">Made in another app. Cabinet keeps it as it is.</p>
    </div>
  );
});
