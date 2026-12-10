import { memo } from 'react';
import { Link2 } from 'lucide-react';
import type { CanvasLinkNode, CanvasNode } from '@cabinet/core/canvas';
import { host } from '../../lib/meta.ts';
import type { NodeRenderProps } from './index.tsx';

export function linkCardLabel(node: CanvasNode) {
  const url = (node as CanvasLinkNode).url;
  return `Open link ${host(url) ?? url}`;
}

/** A bare URL that is not saved in the library (JSON Canvas `link` node). */
export const LinkCard = memo(function LinkCard({ node }: NodeRenderProps) {
  const url = (node as CanvasLinkNode).url;
  return (
    <div className="cv-card-body">
      <div className="cv-kicker">
        <Link2 size={13} aria-hidden /> <span className="cv-kicker-type">link</span>
        {host(url) && <span className="cv-kicker-source">/ {host(url)}</span>}
      </div>
      <div className="cv-title cv-url">{url}</div>
    </div>
  );
});
