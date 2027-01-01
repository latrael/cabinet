import { memo, useContext, useRef, type SyntheticEvent } from 'react';
import { File as FileIcon, FileQuestion } from 'lucide-react';
import type { CanvasFileNode, CanvasFileRef, CanvasItemRef, CanvasNode } from '@cabinet/core/canvas';
import { kindOf, shortTitle } from '@cabinet/core/kinds';
import { fileUrl, thumbUrl } from '../../lib/api.ts';
import { coverOf, pictureUrl } from '../../lib/pictures.ts';
import { Tile } from '../../ui/ui.tsx';
import { COVER_MIN_HEIGHT } from '../geometry.ts';
import { CanvasKindsContext, cardSource } from '../kinds.ts';
import { useNodeEvents } from '../NodeView.tsx';
import type { NodeRenderProps } from './index.tsx';

/** `reading-corner` → `reading corner`: a slug read as words (titles with spaces are kept). */
export function linkWords(target: string) {
  const t = target.split('#')[0].trim();
  return /\s/.test(t) ? t : t.replace(/[-_]+/g, ' ');
}

/** `[[target|alias]]` → alias, `[[target]]` → its words, so wikilinks read as words on a card. */
export function plainLinks(text: string) {
  return text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => alias?.trim() || linkWords(target));
}

function fileName(path: string) {
  return path.split('/').pop() ?? path;
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

export function fileCardLabel(node: CanvasNode, item?: CanvasFileRef) {
  const path = (node as CanvasFileNode).file ?? '';
  if (!item) return `Loading ${fileName(path)}`;
  if (!item.missing) return `Open ${item.title}`;
  if (item.exists) return `File ${fileName(path)}`;
  return `Missing item ${fileName(path)}`;
}

/**
 * The card's context line: the "why I saved this" note, or else the first line of the excerpt.
 * Wikilinks read as plain words. Clamped to two lines by CSS.
 */
export function contextLine(item: Pick<CanvasItemRef, 'why' | 'excerpt'>): string | undefined {
  const why = item.why?.trim();
  if (why) return plainLinks(why);
  const first = item.excerpt
    ?.split('\n')
    .map((l) => l.replace(/^[>#*\-\s“"]+/, '').trim())
    .find(Boolean);
  return first ? plainLinks(first) : undefined;
}

/**
 * A library item: its kind and where it is from, the title and a line of context. Its cover shows
 * when the card is tall enough. An image is its picture, with its name on one line under it.
 * Missing items keep their place with a dashed outline.
 */
export const FileCard = memo(function FileCard({ node, item }: NodeRenderProps) {
  const path = (node as CanvasFileNode).file ?? '';
  if (!item) return <LoadingCard />;
  if (item.missing) return item.exists ? <PlainFileCard node={node} path={path} /> : <MissingCard path={path} />;
  return <ItemCardBody node={node} item={item} />;
});

function ItemCardBody({ node, item }: { node: CanvasNode; item: CanvasItemRef }) {
  const events = useNodeEvents();
  const body = useRef<HTMLDivElement>(null);
  const kind = kindOf(item, useContext(CanvasKindsContext));
  const source = cardSource(item);
  const cover = coverOf(item, kind);
  const image = item.type === 'image';
  const showCover = !!cover && (image || node.height >= COVER_MIN_HEIGHT);
  const context = contextLine(item);
  const onLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (image && img.naturalWidth && img.naturalHeight) events.imageLoaded(node.id, { width: img.naturalWidth, height: img.naturalHeight }, body.current?.offsetHeight ?? 0);
  };
  return (
    <div className="cv-file" data-type={item.type} data-cover={showCover || undefined}>
      {showCover && (
        <div className="cv-cover">
          <img
            src={pictureUrl(cover!, 480)}
            alt=""
            draggable={false}
            loading="lazy"
            onLoad={onLoad}
            onError={(e) => ((e.currentTarget.parentElement as HTMLElement).dataset.failed = 'true')}
          />
        </div>
      )}
      <div ref={body} className="cv-card-body">
        {image && showCover ? (
          <div className="cv-kicker">
            <Tile icon={kind.icon} color={kind.color} size="xs" /> <span className="cv-title">{item.title}</span>
          </div>
        ) : (
          <>
            <div className="cv-kicker">
              <Tile icon={kind.icon} color={kind.color} size="xs" /> <span className="cv-kicker-type">{kind.name}</span>
              {source && <span className="cv-kicker-source">{source}</span>}
            </div>
            <div className="cv-title">{shortTitle(item.title, kind)}</div>
          </>
        )}
        {context && <p className="cv-why">{context}</p>}
      </div>
    </div>
  );
}

/** First load of a large canvas: skeleton lines until the item summaries arrive. */
function LoadingCard() {
  return (
    <div className="cv-card-body cv-loading" aria-busy="true">
      <span className="cv-skeleton" style={{ width: '38%', height: 10 }} />
      <span className="cv-skeleton" style={{ width: '86%', height: 16 }} />
      <span className="cv-skeleton" style={{ width: '64%', height: 16 }} />
    </div>
  );
}

/** The item was deleted or moved outside the app. The card keeps its place and its arrows. */
function MissingCard({ path }: { path: string }) {
  return (
    <div className="cv-card-body">
      <div className="cv-kicker">
        <FileQuestion size={13} strokeWidth={1.8} aria-hidden /> <span className="cv-kicker-type">Missing item</span>
      </div>
      <div className="cv-title cv-missing-path">{path}</div>
      <p className="cv-why">This item is no longer in your library.</p>
    </div>
  );
}

/** A file in the library folder that is not an item, e.g. a picture another app placed. */
function PlainFileCard({ node, path }: { node: CanvasNode; path: string }) {
  const image = IMAGE_FILE.test(path);
  return (
    <div className="cv-file" data-type={image ? 'image' : 'file'} data-cover={image || undefined}>
      {image && (
        <div className="cv-cover">
          <img src={path.toLowerCase().endsWith('.svg') ? fileUrl(path) : thumbUrl(path, 480)} alt="" draggable={false} loading="lazy" />
        </div>
      )}
      <div className="cv-card-body">
        <div className="cv-kicker">
          <FileIcon size={13} strokeWidth={1.8} aria-hidden /> <span className="cv-kicker-type">{image ? 'Image file' : 'File'}</span>
        </div>
        <div className="cv-title">{fileName(path)}</div>
        {node.height >= 120 && !image && <p className="cv-why">{path}</p>}
      </div>
    </div>
  );
}
