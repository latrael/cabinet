// Item rendering shared by the item page and the canvas reader panel (#43): the body split,
// Markdown with wikilinks, the source line, media players and a whole read-only view.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { getSection, splitSections } from '@cabinet/core/format';
import { linkKey } from '@cabinet/core/links';
import { fileUrl, type Item, type ItemDetail } from '../lib/api.ts';
import { useKinds, useToday } from '../lib/base.ts';
import { fillEmbeds } from '../lib/embeds.ts';
import { howOf, useGo, type How } from '../lib/go.tsx';
import { detailResolver, linkTo, renderMarkdown } from '../lib/markdown.ts';
import { host, longDate, TYPE_LABEL } from '../lib/meta.ts';
import { videoIds } from '../lib/video.ts';
import '../lib/embeds.css';

export { videoIds };

// ------------------------------------------------------------------ body helpers

const CONTENT_SECTIONS = new Set(['content', 'timestamps']);

/** The owner's notes (everything but the saved content and timestamps) and the rest. */
export function splitBody(body: string, type: string): { notes: string; rest: string } {
  if (type === 'note') return { notes: body.replace(/\s+$/, ''), rest: '' };
  const { sections, preambleEnd } = splitSections(body);
  let notes = body.slice(0, preambleEnd);
  let rest = '';
  for (const s of sections) {
    const chunk = body.slice(s.start, s.end);
    if (CONTENT_SECTIONS.has(s.heading.toLowerCase())) rest += chunk.replace(/\s+$/, '') + '\n\n';
    else notes += chunk;
  }
  return { notes: notes.replace(/\s+$/, ''), rest: rest.trim() };
}

export function composeBody(notes: string, rest: string): string {
  return [notes.trim(), rest.trim()].filter(Boolean).join('\n\n') + '\n';
}

/**
 * Rendered Markdown. Wikilinks open what they point at: here, in a new tab (⌘-click) or beside (⇧-click).
 * A plain click goes through `onOpenItem` when given (the canvas reader opens it in place). `note`
 * turns on what only the owner's own writing has: equations, coloured blocks, highlights and notes shown in place.
 */
export function Markdown({
  md,
  detail,
  className,
  note,
  onOpenItem,
  onOpenLink,
}: {
  md: string;
  detail?: ItemDetail;
  className?: string;
  note?: boolean;
  onOpenItem?: (id: string) => void;
  /** Gets links to what isn't there yet. */
  onOpenLink?: (target: string, opts: { newTab: boolean; heading?: string }) => void;
}) {
  const go = useGo();
  const kinds = useKinds();
  const now = useToday();
  const root = useRef<HTMLDivElement>(null);
  // Dates read differently on another day.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => renderMarkdown(md, detailResolver(detail, linkKey), { note, kinds }), [md, detail, note, kinds, now]);
  // React leaves the node alone while `html` is the same, so what was filled in stays.
  const content = useMemo(() => ({ __html: html }), [html]);
  useEffect(() => {
    if (note && root.current) fillEmbeds(root.current);
  }, [note, html]);
  const follow = (e: React.MouseEvent, how?: How) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.wikilink, a.embed-card');
    if (!a) return;
    e.preventDefault();
    const { id, target, heading } = a.dataset;
    const to = linkTo(a.dataset);
    if (id && onOpenItem && !how) onOpenItem(id);
    else if (to) go(to.ref, how, to);
    else if (target) onOpenLink?.(target, { newTab: how === 'tab', heading });
  };
  return (
    <div
      ref={root}
      className={`prose-cabinet ${note ? 'md-note ' : ''}${className ?? ''}`}
      onClick={(e) => follow(e, howOf(e))}
      onAuxClick={(e) => e.button === 1 && follow(e, 'tab')}
      dangerouslySetInnerHTML={content}
    />
  );
}

// ------------------------------------------------------------------ source line

type Source = { url?: string; site?: string; author?: string; published?: string };

/** Site link, author, published and saved dates, how it was captured. `dates={false}`: where they are shown already. */
export function ItemSourceLine({ item, className, dates = true }: { item: Item; className?: string; dates?: boolean }) {
  const fm = item.frontmatter as Record<string, unknown>;
  const src = (fm.source ?? {}) as Source;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-faded ${className ?? ''}`}>
      {src.url && (
        <a href={src.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-lamp hover:underline" data-testid="source-link">
          {src.site ?? host(src.url)} <ExternalLink size={11} />
        </a>
      )}
      {src.author && <span>{src.author}</span>}
      {dates && src.published && <span>published {longDate(src.published)}</span>}
      {dates && <span>saved {longDate(item.created)}</span>}
      {typeof fm.captured_via === 'string' && fm.captured_via !== 'web' && <span>via {fm.captured_via}</span>}
      {fm.extraction === 'pending' && (
        <span className="inline-flex items-center gap-1 text-brass">
          <Loader2 size={12} className="animate-spin" /> reading the page
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ media

export interface Timestamp {
  label: string;
  url: string;
  note: string;
  sec: number;
}

/** The `## Timestamps` list of a video item. */
export function parseTimestamps(body: string): Timestamp[] {
  return (getSection(body, 'Timestamps') ?? '')
    .split('\n')
    .map((l) => /^\s*-\s*\[([\d:]+)\]\(([^)]+)\)\s*(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ label: m[1], url: m[2], note: m[3], sec: m[1].split(':').reduce((a, b) => a * 60 + Number(b), 0) }));
}

/**
 * The embedded player (YouTube or Vimeo) and its timestamps; a timestamp seeks the player.
 * `children` go under the list (the item page's add form).
 */
export function VideoPlayer({ item, children, hideEmptyTimestamps }: { item: Item; children?: ReactNode; hideEmptyTimestamps?: boolean }) {
  const url = ((item.frontmatter.source ?? {}) as Source).url;
  const { yt, vm } = videoIds(url);
  const [start, setStart] = useState<number | undefined>(undefined);
  const stamps = parseTimestamps(item.body);
  const src = yt ? `https://www.youtube-nocookie.com/embed/${yt}?rel=0${start !== undefined ? `&start=${start}&autoplay=1` : ''}` : vm ? `https://player.vimeo.com/video/${vm}${start !== undefined ? `#t=${start}s` : ''}` : null;
  const showStamps = stamps.length > 0 || !hideEmptyTimestamps;
  return (
    <div>
      {src ? (
        <div className="aspect-video w-full overflow-hidden bg-ink shadow-[var(--shadow-card)]">
          <iframe key={src} src={src} title={item.title} className="h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" />
        </div>
      ) : null}
      {(showStamps || children) && (
        <div className="mt-4">
          {showStamps && (
            <>
              <h2 className="mb-2 font-sans text-[13px] font-semibold text-ink-soft">Timestamps</h2>
              <ul className="flex flex-col" data-testid="timestamps">
                {stamps.map((s, i) => (
                  <li key={i} className="flex gap-3 border-b border-rule py-1.5 text-[14.5px]">
                    <button className="w-14 shrink-0 text-left font-semibold text-lamp tabular-nums hover:underline" onClick={() => setStart(s.sec)}>
                      {s.label}
                    </button>
                    <span>{s.note}</span>
                    <a href={s.url} target="_blank" rel="noreferrer" className="ml-auto text-faded hover:text-lamp" aria-label="Open at this time">
                      <ExternalLink size={13} />
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

/** The picture, PDF viewer or audio player of an attachment item. Videos use VideoPlayer. */
export function AttachmentMedia({ item, pdfHeight = '72vh' }: { item: Item; pdfHeight?: string }) {
  const attachment = (item.frontmatter as Record<string, unknown>).attachment;
  if (typeof attachment !== 'string' || !attachment) return null;
  if (item.type === 'image')
    return (
      <a href={fileUrl(attachment)} target="_blank" rel="noreferrer">
        <img src={fileUrl(attachment)} alt={item.title} className="max-h-[70vh] shadow-[var(--shadow-lift)]" />
      </a>
    );
  if (item.type === 'pdf')
    return (
      <div className="overflow-hidden border border-rule bg-card shadow-[var(--shadow-card)]">
        <iframe src={fileUrl(attachment)} title={item.title} className="w-full" style={{ height: pdfHeight }} data-testid="pdf-viewer" />
      </div>
    );
  if (item.type === 'audio') return <audio controls src={fileUrl(attachment)} className="w-full" />;
  return null;
}

/** "Saved content", "Text from the PDF" or "Transcript": what Cabinet extracted from the source. */
export function contentHeading(type: string) {
  return type === 'pdf' ? 'Text from the PDF' : type === 'audio' ? 'Transcript' : 'Saved content';
}

// ------------------------------------------------------------------ read-only view

/**
 * An item, read-only: kind, title, source, why it was saved, tags, media, the owner's notes and
 * the saved content. Used by the canvas reader panel (#43); the item page edits the same parts.
 */
export function ItemReader({ detail, onOpenItem }: { detail: ItemDetail; onOpenItem?: (id: string) => void }) {
  const { item } = detail;
  const isNoteLike = item.type === 'note';
  const { notes } = splitBody(item.body, item.type);
  const content = getSection(item.body, 'Content');
  const showContent = !!content && item.type !== 'video';
  return (
    <article className="item-reader" data-testid="item-reader">
      <span className="kicker">{TYPE_LABEL[item.type]}</span>
      <h1 className="mt-1 font-serif text-[27px] leading-tight font-[560] text-ink" data-testid="item-reader-title">
        {item.title}
      </h1>
      <ItemSourceLine item={item} className="mt-2" />
      {!isNoteLike && item.why && (
        <div className="mt-4 border-l-2 border-lamp/40 pl-3">
          <span className="label block">Why I saved this</span>
          <Markdown md={item.why} detail={detail} onOpenItem={onOpenItem} className="!text-[16px] italic" />
        </div>
      )}
      {item.tags.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Tags">
          {item.tags.map((t) => (
            <li key={t} className="chip">
              {t}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 empty:hidden">
        {item.type === 'video' ? <VideoPlayer item={item} hideEmptyTimestamps /> : <AttachmentMedia item={item} pdfHeight="60vh" />}
      </div>
      {notes.trim() && (
        <section className="mt-6">
          {!isNoteLike && <h2 className="mb-1 font-sans text-[13px] font-semibold text-ink-soft">Your notes</h2>}
          <Markdown md={notes} detail={detail} onOpenItem={onOpenItem} note />
        </section>
      )}
      {showContent && (
        <section className="mt-8 border-t border-rule pt-5" data-testid="item-reader-content">
          <h2 className="mb-3 font-sans text-[13px] font-semibold text-ink-soft">{contentHeading(item.type)}</h2>
          <Markdown md={content} detail={detail} onOpenItem={onOpenItem} />
        </section>
      )}
      {!notes.trim() && !showContent && !item.why && item.type !== 'video' && item.type !== 'image' && item.type !== 'pdf' && item.type !== 'audio' && (
        <p className="mt-6 text-[14.5px] text-faded">Nothing written here yet.</p>
      )}
    </article>
  );
}
