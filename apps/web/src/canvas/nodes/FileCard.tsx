import { memo } from 'react';
import { FileQuestion } from 'lucide-react';
import type { CanvasFileNode, CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { thumbUrl } from '../../lib/api.ts';
import { host, TYPE_ICON, TYPE_LABEL } from '../../lib/meta.ts';
import type { NodeRenderProps } from './index.tsx';

/** `[[target|alias]]` → alias, `[[target]]` → target, so wikilinks read as words on a card. */
export function plainLinks(text: string) {
  return text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => (alias ?? target).trim());
}

function fileName(path: string) {
  return path.split('/').pop() ?? path;
}

export function fileCardLabel(node: CanvasNode, item?: CanvasFileRef) {
  if (item && !item.missing) return `Open ${item.title}`;
  return `Missing item ${fileName((node as CanvasFileNode).file ?? '')}`;
}

/** A library item: type, source, title and the "why I saved this" line. Basic version; #34 polishes it. */
export const FileCard = memo(function FileCard({ node, item }: NodeRenderProps) {
  const path = (node as CanvasFileNode).file;
  if (!item || item.missing) {
    return (
      <div className="cv-card-body" data-missing>
        <div className="cv-kicker">
          <FileQuestion size={13} aria-hidden /> <span>{item ? 'Missing item' : 'Loading'}</span>
        </div>
        <div className="cv-title">{path}</div>
        {item && <p className="cv-why">This item is no longer in your library.</p>}
      </div>
    );
  }
  const Icon = TYPE_ICON[item.type];
  const source = item.site ?? host(item.url);
  const cover = item.type === 'image' ? item.cover ?? item.attachment : undefined;
  const line = item.why ?? item.excerpt;
  const shown = line ? plainLinks(line) : undefined;
  return (
    <>
      {cover && <img className="cv-cover" src={thumbUrl(cover, 480)} alt="" draggable={false} loading="lazy" />}
      <div className="cv-card-body">
        <div className="cv-kicker">
          <Icon size={13} aria-hidden /> <span className="cv-kicker-type">{TYPE_LABEL[item.type]}</span>
          {source && <span className="cv-kicker-source">/ {source}</span>}
        </div>
        <div className="cv-title">{item.title}</div>
        {shown && <p className="cv-why">{shown}</p>}
      </div>
    </>
  );
});
