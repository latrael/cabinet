import { memo } from 'react';
import { Link2 } from 'lucide-react';
import type { CanvasLinkNode, CanvasNode } from '@cabinet/core/canvas';
import { host } from '../../lib/meta.ts';
import type { NodeRenderProps } from './index.tsx';

export function linkCardLabel(node: CanvasNode) {
  const url = (node as CanvasLinkNode).url;
  return `Open link ${host(url) ?? url}`;
}

/** `https://www.example.com/a/b/` → `example.com/a/b`, the way a person would say it. */
export function prettyUrl(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * A bare URL that is not saved in the library (JSON Canvas `link` node, e.g. from Obsidian).
 * Same layout as a saved link: host as the source, then the address as the title.
 */
export const LinkCard = memo(function LinkCard({ node }: NodeRenderProps) {
  const url = typeof (node as CanvasLinkNode).url === 'string' ? (node as CanvasLinkNode).url : '';
  const source = host(url);
  const path = prettyUrl(url).slice((source ?? '').length).replace(/^\//, '');
  return (
    <div className="cv-card-body">
      <div className="cv-kicker">
        <Link2 size={13} strokeWidth={1.8} aria-hidden /> <span className="cv-kicker-type">Link</span>
        {source && <span className="cv-kicker-source">/ {source}</span>}
      </div>
      <div className="cv-title cv-url">{path ? decodeSafe(path) : prettyUrl(url) || url}</div>
      <p className="cv-why">Not saved in your library</p>
    </div>
  );
});
