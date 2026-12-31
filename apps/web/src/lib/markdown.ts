import { Marked, Tokenizer, type TokenizerObject, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import { isAttachmentTarget } from '@cabinet/core/links';
import { folderFromTarget, isFolderTarget } from '@cabinet/core/notes';
import { fileUrl, type ItemDetail, type ItemSummary } from './api.ts';
import { mathHtml } from './math.ts';
import { playerUrl } from './video.ts';

export type Resolver = (target: string) => { id: string; title: string; item?: ItemSummary } | null;

export interface RenderOptions {
  /** The owner's own writing: equations, ==highlights== and callouts, and outside links open in a new window. */
  note?: boolean;
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface LinkParts {
  target: string;
  heading?: string;
  /** After the `|`: a label, or a width for a picture. */
  arg?: string;
}

/** The parts of `target#heading|label`. */
export function linkParts(inner: string): LinkParts {
  const pipe = inner.indexOf('|');
  const left = (pipe >= 0 ? inner.slice(0, pipe) : inner).replace(/\\$/, '');
  const arg = pipe >= 0 ? inner.slice(pipe + 1).trim() : undefined;
  const hash = isAttachmentTarget(left.trim()) ? -1 : left.indexOf('#');
  return { target: (hash >= 0 ? left.slice(0, hash) : left).trim(), heading: hash >= 0 ? left.slice(hash + 1).trim() || undefined : undefined, arg: arg || undefined };
}

/** `attachments/2026/12/ab12cd34ef-lecture-1.pdf` is shown as `lecture-1.pdf`. */
export function fileLabel(path: string): string {
  return path.split('/').pop()!.replace(/^[a-z0-9]{10}-/, '');
}

function sizeStyle(arg: string | undefined): string {
  const w = /^(\d{2,4})(?:x\d+)?$/.exec(arg ?? '')?.[1];
  return w ? ` style="width:${w}px"` : '';
}

/** A file from the library, shown in place: picture, video, sound, PDF, or a link to anything else. */
export function fileEmbedHtml(path: string, arg?: string): string {
  const url = escapeHtml(fileUrl(path));
  const name = escapeHtml(fileLabel(path));
  if (/\.(png|jpe?g|gif|webp|avif|svg|heic)$/i.test(path)) return `<img src="${url}" alt="${sizeStyle(arg) ? name : escapeHtml(arg ?? name)}"${sizeStyle(arg)} loading="lazy">`;
  if (/\.(mp4|m4v|mov|webm)$/i.test(path)) return `<video controls preload="metadata" src="${url}"${sizeStyle(arg)}></video>`;
  if (/\.(mp3|m4a|ogg|oga|opus|wav)$/i.test(path)) return `<audio controls preload="metadata" src="${url}"></audio>`;
  if (/\.pdf$/i.test(path)) return `<iframe class="embed-pdf" src="${url}" title="${name}" loading="lazy"></iframe>`;
  return `<a class="embed-file" href="${url}" target="_blank" rel="noreferrer">${name}</a>`;
}

function videoHtml(src: string, title: string): string {
  return `<span class="embed-video"><iframe src="${escapeHtml(src)}" title="${escapeHtml(title)}" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen"></iframe></span>`;
}

/** `![[target]]`: a file, or a saved item shown by what it is. Notes are filled in by `fillEmbeds`. */
export function embedHtml(parts: LinkParts, found: ReturnType<Resolver>): string {
  const { target, heading, arg } = parts;
  if (isAttachmentTarget(target)) return fileEmbedHtml(target, arg);
  if (isFolderTarget(target)) return `<a class="wikilink wikilink-folder" data-folder="${escapeHtml(folderFromTarget(target))}" href="#">${escapeHtml(arg ?? folderFromTarget(target))}</a>`;
  if (!found) return `<span class="embed-missing">${escapeHtml(target)} isn’t in your cabinet yet</span>`;
  const item = found.item;
  if (item?.attachment && ['image', 'pdf', 'audio'].includes(item.type)) return fileEmbedHtml(item.attachment, arg);
  const player = item?.type === 'video' ? playerUrl(item.url) : null;
  if (player) return videoHtml(player, found.title);
  if (item?.type === 'note') return `<span class="embed-note" data-embed-note="${escapeHtml(found.id)}"${heading ? ` data-heading="${escapeHtml(heading)}"` : ''}>${escapeHtml(found.title)}</span>`;
  const about = [item?.site, item?.excerpt?.slice(0, 160)].filter(Boolean).join(' · ');
  return `<a class="embed-card" data-id="${escapeHtml(found.id)}" href="/item/${escapeHtml(found.id)}"><span class="embed-card-title">${escapeHtml(found.title)}</span>${about ? `<span class="embed-card-about">${escapeHtml(about)}</span>` : ''}</a>`;
}

/** The address a Markdown picture or link points at; a path inside the library is served from `/files`. */
export function mediaUrl(href: string): string {
  const local = href.replace(/^(?:\.{0,2}\/)+/, '');
  if (!/^attachments\//.test(local)) return href;
  try {
    return fileUrl(decodeURI(local));
  } catch {
    return fileUrl(local);
  }
}

/** `![alt|300](src)`: a picture, or a player when the address is a video. */
export function imageHtml(href: string, text: string): string {
  const player = playerUrl(href);
  if (player) return videoHtml(player, text || 'Video');
  const bar = text.lastIndexOf('|');
  const size = sizeStyle(bar >= 0 ? text.slice(bar + 1).trim() : /^\d{2,4}$/.test(text) ? text : undefined);
  const local = href.replace(/^(?:\.{0,2}\/)+/, '');
  if (/^attachments\//.test(local) && !/\.(png|jpe?g|gif|webp|avif|svg|heic)$/i.test(local)) return fileEmbedHtml(local);
  if (!/^(https?:|\/files\/|data:image\/(?!svg))/i.test(mediaUrl(href))) return `<span class="embed-missing">${escapeHtml(href)}</span>`;
  return `<img src="${escapeHtml(mediaUrl(href))}" alt="${escapeHtml(bar >= 0 ? text.slice(0, bar) : text)}"${size} loading="lazy">`;
}

/** `[!type] Title` at the start of a quote makes it a callout. */
export const CALLOUT = /^\[!([\w-]+)\][+-]?[ \t]*([^\n]*)/;
/** The six tones callouts come in; the many names other apps use map onto them. */
export function calloutTone(type: string): string {
  const t = type.toLowerCase();
  if (['tip', 'hint', 'important', 'success', 'check', 'done'].includes(t)) return 'tip';
  if (['warning', 'caution', 'attention'].includes(t)) return 'warning';
  if (['danger', 'error', 'bug', 'failure', 'fail', 'missing'].includes(t)) return 'danger';
  if (['question', 'help', 'faq', 'todo'].includes(t)) return 'question';
  if (['example', 'quote', 'cite', 'abstract', 'summary', 'tldr'].includes(t)) return 'example';
  return 'note';
}
export function calloutTitle(type: string, title: string): string {
  return title.trim() || type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
}

/** Columns of space at the start of a line. */
const indentOf = (line: string) => [.../^[ \t]*/.exec(line)![0]].reduce((n, c) => n + (c === '\t' ? 4 - (n % 4) : 1), 0);

/** The part of `src` that is a list: up to the first line that is neither an item nor indented under one. */
function listOnly(src: string): string {
  let inner = 0;
  let at = 0;
  for (const line of src.split('\n')) {
    const indent = indentOf(line);
    if (line.trim() && indent >= inner && at > 0) {
      // Belongs to the item above.
    } else if (line.trim()) {
      const m = /^[ \t]*([-*+]|\d{1,9}[.)])(?:([ \t]+)(?=\S)|[ \t]*$)/.exec(line);
      if (!m) return at ? src.slice(0, at) : src;
      const gap = m[2]?.length ?? 1;
      inner = indent + m[1].length + (gap > 4 ? 1 : gap);
    }
    at += line.length + 1;
  }
  return src;
}

/** Notes are read the way the editor shows them (see `plainTyping`): a line never changes the one above it. */
const plainBlocks: TokenizerObject = {
  lheading: () => undefined,
  code: () => undefined,
  heading: (src) => (/^ {0,3}#+(?:\n|$)/.test(src) ? undefined : false),
  list(src) {
    const text = listOnly(src);
    const extra = /^ {4,}(?=(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\n|$))/.exec(text)?.[0].length;
    if (!extra) return Tokenizer.prototype.list.call(this, text);
    // A list with spaces in front of all of it is still a list.
    const token = Tokenizer.prototype.list.call(this, text.replace(new RegExp(`^ {1,${extra}}`, 'gm'), ''));
    if (token) token.raw = text.split('\n').slice(0, token.raw.split('\n').length).join('\n');
    return token;
  },
  paragraph(src) {
    const item = /\n(?= {0,3}(?:[-*+]|\d{1,9}[.)])[ \t])/.exec(src);
    return Tokenizer.prototype.paragraph.call(this, item ? src.slice(0, item.index + 1) : src);
  },
  blockquote(src) {
    return Tokenizer.prototype.blockquote.call(this, /^(?: {0,3}>[^\n]*(?:\n|$))+/.exec(src)?.[0] ?? src);
  },
};

/** Render Cabinet Markdown (wikilinks, embeds, task lists; in notes also maths and callouts) to safe HTML. */
export function renderMarkdown(md: string, resolve: Resolver, opts: RenderOptions = {}): string {
  // Players, equations and embeds are built here from escaped parts. They wait in slots while the
  // rest is sanitized, so the sanitizer can stay strict about everything that comes from the text.
  const slots: string[] = [];
  const slot = (html: string) => `<span data-slot="${slots.push(html) - 1}"></span>`;
  const marked = new Marked({ gfm: true, breaks: !!opts.note });
  if (opts.note) marked.use({ tokenizer: plainBlocks });
  marked.use({
    extensions: [
      {
        name: 'wikiembed',
        level: 'inline',
        start: (src: string) => src.indexOf('![['),
        tokenizer(src: string) {
          const m = /^!\[\[([^\]\n]+?)\]\]/.exec(src);
          return m ? { type: 'wikiembed', raw: m[0], inner: m[1] } : undefined;
        },
        renderer(token: any) {
          const parts = linkParts(token.inner);
          const file = isAttachmentTarget(parts.target);
          const found = file ? null : resolve(parts.target);
          // Outside notes (canvas cards, chat, saved pages) an embedded item stays a link.
          if (!opts.note && found) return `<a class="wikilink" data-id="${escapeHtml(found.id)}" href="/item/${escapeHtml(found.id)}">${escapeHtml(found.title)}</a>`;
          if (!opts.note && !file) return `<span class="wikilink unresolved">${escapeHtml(parts.target)}</span>`;
          if (!opts.note && /\.pdf$/i.test(parts.target)) return `<a href="${escapeHtml(fileUrl(parts.target))}" target="_blank" rel="noreferrer">${escapeHtml(parts.target.split('/').pop()!)}</a>`;
          return slot(embedHtml(parts, found));
        },
      },
      {
        name: 'wikilink',
        level: 'inline',
        start: (src: string) => src.indexOf('[['),
        tokenizer(src: string) {
          const m = /^\[\[([^\]\n]+?)\]\]/.exec(src);
          return m ? { type: 'wikilink', raw: m[0], ...linkParts(m[1]) } : undefined;
        },
        renderer(token: any) {
          const { target, heading, arg } = token as LinkParts;
          if (isAttachmentTarget(target)) return `<a href="${escapeHtml(fileUrl(target))}" target="_blank" rel="noreferrer">${escapeHtml(arg ?? fileLabel(target))}</a>`;
          if (isFolderTarget(target)) return `<a class="wikilink wikilink-folder" data-folder="${escapeHtml(folderFromTarget(target))}" href="#">${escapeHtml(arg ?? folderFromTarget(target))}</a>`;
          const r = resolve(target);
          const label = escapeHtml(arg ?? (r?.title ?? target) + (heading ? ` › ${heading}` : ''));
          return r
            ? `<a class="wikilink" data-id="${escapeHtml(r.id)}"${heading ? ` data-heading="${escapeHtml(heading)}"` : ''} href="/item/${escapeHtml(r.id)}">${label}</a>`
            : `<a class="wikilink unresolved" data-target="${escapeHtml(target)}" href="#" title="Not in your library yet">${label}</a>`;
        },
      },
      ...(opts.note
        ? [
            {
              name: 'mathblock',
              level: 'block' as const,
              start: (src: string) => /(?:^|\n) {0,3}\$\$/.exec(src)?.index,
              tokenizer(src: string) {
                const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
                return m ? { type: 'mathblock', raw: m[0], tex: m[1] } : undefined;
              },
              renderer: (token: any) => slot(mathHtml(token.tex, true)),
            },
            {
              name: 'math',
              level: 'inline' as const,
              start: (src: string) => src.indexOf('$'),
              tokenizer(src: string) {
                const block = /^\$\$([^\n]+?)\$\$/.exec(src);
                if (block) return { type: 'math', raw: block[0], tex: block[1], display: true };
                const m = INLINE_MATH.exec(src);
                return m ? { type: 'math', raw: m[0], tex: m[1], display: false } : undefined;
              },
              renderer: (token: any) => slot(mathHtml(token.tex, token.display)),
            },
            {
              name: 'highlight',
              level: 'inline' as const,
              start: (src: string) => src.indexOf('=='),
              tokenizer(this: any, src: string) {
                const m = /^==(?=\S)([^\n]*?\S)==/.exec(src);
                return m ? { type: 'highlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
              },
              renderer(this: any, token: any) {
                return `<mark>${this.parser.parseInline(token.tokens)}</mark>`;
              },
            },
          ]
        : []),
    ],
    renderer: {
      image({ href, text }: Tokens.Image) {
        return slot(imageHtml(href, text));
      },
      ...(opts.note
        ? {
            link(this: any, { href, title, tokens }: Tokens.Link) {
              const url = mediaUrl(href);
              const outside = /^(https?:|mailto:|\/files\/)/i.test(url);
              return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ''}${outside ? ' target="_blank" rel="noreferrer"' : ''}>${this.parser.parseInline(tokens)}</a>`;
            },
            blockquote(this: any, token: Tokens.Blockquote) {
              const m = CALLOUT.exec(token.text);
              if (!m) return `<blockquote>${this.parser.parse(token.tokens)}</blockquote>`;
              const body = token.text.slice(m[0].length).replace(/^\n+/, '');
              return `<div class="callout" data-tone="${calloutTone(m[1])}"><p class="callout-title">${escapeHtml(calloutTitle(m[1], m[2]))}</p>${body ? marked.parser(marked.lexer(body)) : ''}</div>`;
            },
          }
        : {}),
    },
  });
  const html = marked.parse(md, { async: false }) as string;
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'data-id', 'data-target', 'data-folder', 'data-heading', 'data-slot', 'data-tone', 'loading'] }).replace(
    /<span data-slot="(\d+)"><\/span>/g,
    (_, n) => slots[Number(n)] ?? '',
  );
}

/**
 * `$x$`, the way other Markdown apps read it: no space just inside the dollars and no digit right
 * after the last one, so "$5 and $10" stays money.
 */
export const INLINE_MATH = /^\$(?![\s$])((?:\\.|[^$\\\n])*?(?:\\.|[^\s$\\]))\$(?!\d)/;

export interface Heading {
  level: number;
  text: string;
  line: number;
  pos: number;
}

/** The headings of a note, skipping code. */
export function headings(md: string): Heading[] {
  const out: Heading[] = [];
  let fence: string | null = null;
  let pos = 0;
  md.split('\n').forEach((line, i) => {
    const f = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) fence = fence ? null : f;
    const m = fence || f ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: m[2], line: i, pos });
    pos += line.length + 1;
  });
  return out;
}

const plain = (s: string) => s.replace(/[*_`~=]+/g, '').trim().toLowerCase();

export function findHeading(md: string, heading: string): Heading | undefined {
  return headings(md).find((h) => plain(h.text) === plain(heading));
}

/** The part of a note under one heading, up to the next heading of the same or a higher level. */
export function sectionUnder(md: string, heading: string): string | null {
  const all = headings(md);
  const at = all.findIndex((h) => plain(h.text) === plain(heading));
  if (at < 0) return null;
  const end = all.slice(at + 1).find((h) => h.level <= all[at].level);
  return md.slice(all[at].pos, end?.pos);
}

/** A resolver for a loaded item, from the links the server already resolved. */
export function detailResolver(detail: ItemDetail | undefined, key: (s: string) => string): Resolver {
  const map = new Map<string, ItemSummary>();
  for (const o of detail?.outgoing ?? []) if (o.item) map.set(key(o.target), o.item);
  return (target) => {
    const i = map.get(key(target));
    return i ? { id: i.id, title: i.title, item: i } : null;
  };
}
