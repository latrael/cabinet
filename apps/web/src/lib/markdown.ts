import { Marked, Renderer, Tokenizer, type Token, type TokenizerObject, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import { dayTitle, isDay } from '@cabinet/core/days';
import { COLORS, DAY_KIND, DEFAULT_KINDS, kindOf, shortTitle, type Color, type Kind } from '@cabinet/core/kinds';
import type { Ref } from '@cabinet/core/layout';
import { isAttachmentTarget } from '@cabinet/core/links';
import { folderFromTarget, isFolderTarget } from '@cabinet/core/notes';
import type { ItemType } from '@cabinet/core/types';
import { dueLabel, isLate } from '../tasks/TaskRow.tsx';
import { fileUrl, type ItemDetail, type ItemSummary } from './api.ts';
import { today } from './base.ts';
import { mathHtml } from './math.ts';
import { tileHtml } from './tiles.ts';
import { playerUrl } from './video.ts';

export type Resolver = (target: string) => { id: string; title: string; item?: ItemSummary } | null;

export interface RenderOptions {
  /** The owner's own writing: equations, ==highlights== and coloured blocks, and outside links open in a new window. */
  note?: boolean;
  /** The owner's kinds, for the tile in front of a link. */
  kinds?: Kind[];
  /** Say on which line of the Markdown each block starts (`data-line`, from 0), and let the checkboxes be pressed. */
  lines?: boolean;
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
  if (isFolderTarget(target)) return linkHtml(parts, null);
  if (!found) return `<span class="embed-missing">${escapeHtml(target)} isn’t in your cabinet yet</span>`;
  const item = found.item;
  if (item?.attachment && ['image', 'pdf', 'audio'].includes(item.type)) return fileEmbedHtml(item.attachment, arg);
  const player = item?.type === 'video' ? playerUrl(item.url) : null;
  if (player) return videoHtml(player, found.title);
  if (item?.type === 'note') return `<span class="embed-note" data-embed-note="${escapeHtml(found.id)}"${heading ? ` data-heading="${escapeHtml(heading)}"` : ''}>${escapeHtml(found.title)}</span>`;
  const about = [item?.site, item?.excerpt?.slice(0, 160)].filter(Boolean).join(' · ');
  return `<a class="embed-card" data-id="${escapeHtml(found.id)}"${item ? ` data-type="${escapeHtml(item.type)}"` : ''} href="/item/${escapeHtml(found.id)}"><span class="embed-card-title">${escapeHtml(found.title)}</span>${about ? `<span class="embed-card-about">${escapeHtml(about)}</span>` : ''}</a>`;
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

// ------------------------------------------------------------ links and dates

/** "December 31", with the year when it is another one. */
export const dayLabel = (day: string) => dayTitle(day).replace(`, ${today().slice(0, 4)}`, '');

/**
 * A `[[link]]`: the tile of its kind and its name. What it points at is in its data attributes (see `linkTo`).
 * The editor draws its links with this too.
 */
export function linkHtml({ target, heading, arg }: LinkParts, found: ReturnType<Resolver>, kinds: Kind[] = DEFAULT_KINDS): string {
  const e = escapeHtml;
  const mention = (attrs: string, label: string, icon?: string, color?: Color) => `<a class="wikilink ui-mention" ${attrs}>${icon ? tileHtml(icon, color) : ''}<u>${e(label)}</u></a>`;
  if (isAttachmentTarget(target)) return `<a data-file href="${e(fileUrl(target))}" target="_blank" rel="noreferrer">${e(arg ?? fileLabel(target))}</a>`;
  if (isFolderTarget(target)) {
    const folder = folderFromTarget(target);
    return mention(`data-folder="${e(folder)}" href="#"`, arg ?? folder, 'folder');
  }
  const item = found?.item;
  const kind = item && kindOf(item, kinds);
  const day = isDay(target) ? target : item?.kind === DAY_KIND && isDay(item.slug) ? item.slug : null;
  const under = heading ? ` › ${heading}` : '';
  if (day) {
    const { icon, color } = kind ?? kinds.find((k) => k.id === DAY_KIND) ?? DEFAULT_KINDS.find((k) => k.id === DAY_KIND)!;
    return mention(`data-day="${day}" data-target="${day}" href="/day/${day}"`, arg ?? dayLabel(day) + under, icon, color);
  }
  if (!found) return `<a class="wikilink unresolved" data-target="${e(target)}"${heading ? ` data-heading="${e(heading)}"` : ''} href="#" title="Not in your library yet">${e(arg ?? target + under)}</a>`;
  const attrs = `data-id="${e(found.id)}"${item ? ` data-type="${escapeHtml(item.type)}"` : ''}${heading ? ` data-heading="${e(heading)}"` : ''} href="/${item?.type === 'note' ? 'notes' : 'item'}/${e(found.id)}"`;
  return mention(attrs, arg ?? shortTitle(found.title, kind) + under, kind?.icon, kind?.color);
}

/** Where a link drawn by `linkHtml` or `embedHtml` goes. Null when there is nothing there yet, or it leads out of Cabinet. */
export function linkTo({ id, type, day, folder, heading }: DOMStringMap): { ref: Ref; item?: { type: ItemType }; heading?: string } | null {
  if (day) return { ref: `day:${day}` };
  if (folder) return { ref: `folder:${folder}` };
  return id ? { ref: `item:${id}`, item: type ? { type: type as ItemType } : undefined, heading } : null;
}

/** `due:2026-12-31` in what is left of a task. */
export const DUE = /^due:(\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)(?=$|[\s.,;)])/;
/** When a task is due, in words. */
export function dueHtml(due: string, done: boolean): string {
  const now = today();
  return `<span class="md-due"${isLate({ due, done }, now) ? ' data-late' : ''}>${escapeHtml(dueLabel(due, now))}</span>`;
}

// ------------------------------------------------------------ coloured blocks

const CALLOUT = /^\[!([\w-]+)((?:\|[\w -]*)*)\][+-]?[ \t]*([^\n]*)/;
/** Other names for the colours. Anything that is not here or in `COLORS` is blue, like `note`. */
const TONES: Partial<Record<Color, string[]>> = {
  green: ['tip', 'hint', 'success', 'check', 'done'],
  gold: ['yellow', 'todo'],
  orange: ['warning', 'caution', 'attention'],
  red: ['danger', 'error', 'bug', 'failure', 'fail', 'missing'],
  pink: ['important'],
  purple: ['question', 'help', 'faq'],
  teal: ['example', 'abstract', 'summary', 'tldr'],
  gray: ['grey', 'quote', 'cite'],
};

export interface Callout {
  color: Color;
  /** How much of the page it takes, next to others that say the same. */
  width?: 'half' | 'third';
  /** What is written after the mark. */
  written: string;
  /** What it shows as its title: what is written, or else the name of its type. A colour is not a title. */
  title: string;
  /** Characters before the title: `[!green|half] `. */
  mark: number;
}

/** `[!green|half] Title` at the start of a quote makes it a coloured block. */
export function parseCallout(quote: string): Callout | null {
  const m = CALLOUT.exec(quote);
  if (!m) return null;
  const type = m[1].toLowerCase();
  const plain = COLORS.find((c) => c === type) ?? (type === 'yellow' ? 'gold' : type === 'grey' ? 'gray' : undefined);
  const width = m[2].split('|').map((w) => w.trim().toLowerCase()).find((w): w is 'half' | 'third' => w === 'half' || w === 'third');
  const written = m[3].trim();
  return {
    color: plain ?? COLORS.find((c) => TONES[c]?.includes(type)) ?? 'blue',
    width,
    written,
    title: written || (plain ? '' : type[0].toUpperCase() + type.slice(1)),
    mark: m[0].length - m[3].length,
  };
}

// ------------------------------------------------------------ the space between blocks

/** What a block is to the space around it. A `label` is a line that is bold from end to end, a `block` is a quote, a table, code or an equation. */
export type Near = 'callout' | 'heading' | 'label' | 'block' | 'rule' | 'list' | 'text';
/** The sizes of it (see embeds.css). */
export type Space = 'callout' | 'heading' | 'label' | 'block' | 'list' | 'text';

const BOLD = String.raw`(?:\*\*\*(?=\S)(?:(?!\*\*\*).)+(?<=\S)\*\*\*|\*\*(?![\s*])(?:(?!\*\*).)+(?<=\S)\*\*|__(?=[^\s_])(?:(?!__).)+(?<=\S)__)`;
const LABEL = new RegExp(`^ {0,3}${BOLD}[:.]?[ \\t]*$`);
const LABELS = new RegExp(`^(?: {0,3}${BOLD}[:.]?[ \\t]*(?:\\n|$))+`);
const NEXT_LABEL = new RegExp(`(?:^|\\n) {0,3}${BOLD}[:.]?[ \\t]*(?:\\n|$)`);

/** A line that is bold from end to end. It stands over what follows, like a small heading. */
export const isLabel = (line: string) => LABEL.test(line);

/** The space between two blocks, by what they are. `null` is the start or the end. */
export function spaceBetween(above: Near | null, below: Near | null): Space {
  if (above === 'callout' || below === 'callout') return 'callout';
  if (above === 'heading' || (above === 'label' && below !== 'label')) return 'heading';
  if (below === 'label' && above !== 'label') return 'label';
  // A heading has the rest of its space itself.
  if (below === 'heading') return 'text';
  if (above === 'block' || below === 'block') return 'block';
  return below === 'list' ? 'list' : 'text';
}

/**
 * The space between two blocks with `n` blank lines between them, line by line, for reading and writing alike.
 * One blank line is the space there has to be, and so is none: it is there by itself. More add whole lines. The
 * order is such that the line you are about to type on is a whole one already, so nothing around it moves when
 * you do. `null` is the start or the end.
 */
export function blankLines(n: number, above: Near | null, below: Near | null): Array<Space | 'full'> {
  const full = (k: number) => Array<'full'>(k).fill('full');
  // Two lines of text right under each other are one paragraph.
  if (!n) return above && below && !(above === 'text' && below === 'text') ? [spaceBetween(above, below)] : [];
  if (!above) return full(n);
  if (!below) return n < 2 ? full(n) : [spaceBetween(above, null), ...full(n - 1)];
  if (n === 1) return [spaceBetween(above, below)];
  if (n === 2) return ['full', spaceBetween(null, below)];
  return [spaceBetween(above, null), ...full(n - 2), spaceBetween(null, below)];
}

// ------------------------------------------------------------ Markdown

/** A block as `marked` reads it, with what `arrange` adds. */
type Block = Token & {
  /** Where it starts. */
  line?: number;
  items?: Block[];
  tokens?: Block[];
  /** The blank lines after an item of a list. */
  after?: Array<Space | 'full'>;
};

const breaks = (s: string) => s.split('\n').length - 1;
/** Line breaks at the end: blocks take some of the blank lines after them along. */
const trailing = (raw: string) => breaks(/\s*$/.exec(raw)![0]);
const calloutOf = (t: Token) => (t.type === 'blockquote' ? parseCallout((t as Tokens.Blockquote).text) : null);

const NEAR: Record<string, Near> = { heading: 'heading', label: 'label', list: 'list', hr: 'rule', blockquote: 'block', code: 'block', table: 'block', mathblock: 'block' };
/** In a list, only headings have a space of their own. */
function near(t: Token, listed = false): Near {
  if (t.type === 'columns' || calloutOf(t)) return 'callout';
  const n = NEAR[t.type] ?? 'text';
  return listed && n !== 'heading' && n !== 'list' ? 'text' : n;
}

/** Put callouts that say `half` or `third` together when they follow each other. */
function inColumns(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < blocks.length; ) {
    const width = calloutOf(blocks[i])?.width;
    let end = i + 1;
    while (width && end < blocks.length && calloutOf(blocks[end])?.width === width) end++;
    const run = blocks.slice(i, end);
    out.push(run.length > 1 ? ({ type: 'columns', raw: run.at(-1)!.raw, width, blocks: run } as unknown as Block) : run[0]);
    i = end;
  }
  return out;
}

/**
 * The blocks of a note with the lines they start on, the blank lines between them as blocks of their own,
 * and callouts put side by side. `above` is what comes before the first one. `open`: the text ends here
 * without a line break, so blank lines at the end count. In a list and in a quote (`within`), lines that are
 * written right under each other stay that way.
 */
function arrange(tokens: Block[], line: number, { above = null, open = false, columns = false, within }: { above?: Near | null; open?: boolean; columns?: boolean; within?: 'list' | 'quote' } = {}): Block[] {
  let at = line;
  let blank = 0;
  const gap = new Map<Block, number>();
  const blocks: Block[] = [];
  for (const t of tokens) {
    if (t.type === 'space') blank += breaks(t.raw);
    else {
      t.line = at;
      // The first of them ends the block before.
      gap.set(t, Math.max(0, blank - (blocks.length ? 1 : 0)));
      blank = trailing(t.raw);
      blocks.push(t);
      if (t.type === 'list') arrangeItems(t);
      else if (t.type === 'blockquote' && !calloutOf(t)) t.tokens = arrange(t.tokens ?? [], at, { open: true, within: 'quote' });
    }
    at += breaks(t.raw);
  }
  const shown = columns ? inColumns(blocks) : blocks;
  const out: Block[] = [];
  const listed = within === 'list';
  const space = (gaps: Array<Space | 'full'>) => gaps.length && out.push({ type: 'gaps', raw: '', gaps } as unknown as Block);
  shown.forEach((t, i) => {
    const first = t.type === 'columns' ? (t as unknown as { blocks: Block[] }).blocks[0] : t;
    const blank = gap.get(first)!;
    if (blank || (i && !within)) space(blankLines(blank, i ? near(shown[i - 1], listed) : above, near(t, listed)));
    out.push(t);
  });
  if (open) space(blankLines(blank + (shown.length ? 0 : 1), shown.length ? near(shown.at(-1)!, listed) : above, null));
  return out;
}

function arrangeItems(list: Block) {
  let at = list.line!;
  list.items!.forEach((item, i) => {
    item.line = at;
    at += breaks(item.raw);
    const blank = trailing(item.raw) - 1;
    if (blank > 0 && i < list.items!.length - 1) item.after = blankLines(blank, 'text', 'list');
    item.tokens = arrange(item.tokens ?? [], item.line, { within: 'list' });
  });
}

const gapHtml = (gaps: Array<Space | 'full'> = []) => gaps.map((by) => `<div class="md-gap" data-by="${by}"></div>`).join('');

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

/** Render Cabinet Markdown (wikilinks, embeds, task lists; in notes also maths and coloured blocks) to safe HTML. */
export function renderMarkdown(md: string, resolve: Resolver, opts: RenderOptions = {}): string {
  // Players, equations, embeds and tiles are built here from escaped parts. They wait in slots while the
  // rest is sanitized, so the sanitizer can stay strict about everything that comes from the text.
  const slots: string[] = [];
  const slot = (html: string) => `<span data-slot="${slots.push(html) - 1}"></span>`;
  const at = (t: unknown) => (opts.lines ? ` data-line="${(t as Block).line ?? 0}"` : '');
  const marked = new Marked({ gfm: true, breaks: !!opts.note });
  /** `order` is its place among others side by side, for when they are on top of each other. */
  const callout = (parser: { parse(t: Token[]): string; parseInline(t: Token[]): string }, token: Tokens.Blockquote, order?: number): string => {
    const c = parseCallout(token.text)!;
    const end = token.text.indexOf('\n');
    const line = (token as unknown as Block).line ?? 0;
    const body = end < 0 ? '' : parser.parse(arrange(marked.lexer(token.text.slice(end + 1)) as Block[], line + 1, { above: 'heading', open: true }));
    const title = c.title && `<p class="callout-title"${at(token)}>${parser.parseInline(marked.Lexer.lexInline(c.title, marked.defaults))}</p>`;
    return `<div class="callout c-${c.color}"${order === undefined ? '' : ` style="order:${order}"`}${at(token)}>${title}${body}</div>\n`;
  };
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
          const { target } = token as LinkParts;
          return slot(linkHtml(token as LinkParts, isAttachmentTarget(target) || isFolderTarget(target) ? null : resolve(target), opts.kinds));
        },
      },
      {
        name: 'due',
        level: 'inline',
        start: (src: string) => /(?<=\s)due:\d/.exec(src)?.index,
        tokenizer(src: string) {
          const m = DUE.exec(src);
          return m ? { type: 'due', raw: m[0], due: m[1] } : undefined;
        },
        // Only a task has a date (see `listitem`).
        renderer: (token: any) => (token.task ? dueHtml(token.due, token.done) : escapeHtml(token.raw)),
      },
      { name: 'gaps', renderer: (token: any) => gapHtml(token.gaps) },
      {
        name: 'columns',
        renderer(this: any, token: any) {
          const blocks = token.blocks as Tokens.Blockquote[];
          const columns: string[] = Array(Math.min(token.width === 'third' ? 3 : 2, blocks.length)).fill('');
          blocks.forEach((b, i) => (columns[i % columns.length] += callout(this.parser, b, i)));
          return `<div class="md-cols" data-cols="${columns.length}"><div>${columns.map((c) => `<div>${c}</div>`).join('')}</div></div>\n`;
        },
      },
      ...(opts.note
        ? [
            {
              name: 'label',
              level: 'block' as const,
              start: (src: string) => NEXT_LABEL.exec(src)?.index,
              tokenizer(this: any, src: string) {
                // In a list it is the text of an item.
                const raw = this.lexer.state.top && LABELS.exec(src)?.[0];
                return raw ? { type: 'label', raw, tokens: this.lexer.inline(raw.trim()) } : undefined;
              },
              renderer(this: any, token: any) {
                return `<p${at(token)}>${this.parser.parseInline(token.tokens)}</p>\n`;
              },
            },
            {
              name: 'mathblock',
              level: 'block' as const,
              start: (src: string) => /(?:^|\n) {0,3}\$\$/.exec(src)?.index,
              tokenizer(src: string) {
                const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
                return m ? { type: 'mathblock', raw: m[0], tex: m[1] } : undefined;
              },
              renderer: (token: any) => `<div class="md-math"${at(token)}>${slot(mathHtml(token.tex, true))}</div>`,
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
              renderer: (token: any) => (token.display ? `<span class="md-math">${slot(mathHtml(token.tex, true))}</span>` : slot(mathHtml(token.tex, false))),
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
              return calloutOf(token) ? callout(this.parser, token) : `<blockquote${at(token)}>${this.parser.parse(token.tokens)}</blockquote>\n`;
            },
            paragraph(this: any, token: Tokens.Paragraph) {
              return `<p${at(token)}>${this.parser.parseInline(token.tokens)}</p>\n`;
            },
            heading(this: any, token: Tokens.Heading) {
              return `<h${token.depth}${at(token)}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
            },
            code(token: Tokens.Code) {
              const lang = token.lang?.trim();
              return `<pre${at(token)}${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(token.text)}\n</code></pre>\n`;
            },
            table(this: any, token: Tokens.Table) {
              return Renderer.prototype.table.call(this, token).replace('<table>', `<table${at(token)}>`);
            },
          }
        : {}),
      listitem(this: any, item: Tokens.ListItem) {
        const open = item.tokens.filter((t) => t.type !== 'checkbox');
        // With blank lines in the list the box is in the paragraph; here it always comes before the text.
        const first = open.find((t): t is Tokens.Paragraph => t.type === 'paragraph');
        if (item.task && first) first.tokens = first.tokens.filter((t) => t.type !== 'checkbox');
        for (const t of item.task ? open : []) {
          if (t.type === 'text' || t.type === 'paragraph') for (const x of (t as Tokens.Text).tokens ?? []) if ((x as Token).type === 'due') Object.assign(x, { task: true, done: item.checked });
        }
        const inside = open.map((t) => (item.task && t.type === 'text' ? `<span class="md-text">${this.parser.parse([t])}</span>` : this.parser.parse([t]))).join('');
        const box = item.task ? `<input type="checkbox" aria-label="${item.checked ? 'Done' : 'To do'}"${item.checked ? ' checked=""' : ''}${opts.lines ? '' : ' disabled=""'}>` : '';
        return `<li${item.task ? ` class="md-task"${item.checked ? ' data-done=""' : ''}` : ''}${at(item)}>${box}${inside}${gapHtml((item as unknown as Block).after)}</li>\n`;
      },
    },
  });
  const html = opts.note ? marked.parser(arrange(marked.lexer(md) as Block[], 0, { columns: true })) : (marked.parse(md, { async: false }) as string);
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'loading'], FORBID_TAGS: ['style'] }).replace(/<span data-slot="(\d+)"><\/span>/g, (_, n) => slots[Number(n)] ?? '');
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
