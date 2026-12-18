import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import TurndownService from 'turndown';
import type { Item } from '@cabinet/core';
import type { ServerContext } from './context.ts';
import { normalizeUrl } from './capture/web.ts';

/**
 * Email capture (PRD §4.3): poll an IMAP mailbox, file each unread message as an
 * item, then mark it \Seen and leave it in place. Parsing and filing are pure
 * (`readEmail`, `fileEmail`) so they can be tested without a mail server.
 */

const MAX_BODY_CHARS = 20_000;
const MAX_LINKS = 5;
const MAX_LINK_ONLY_WORDS = 20;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MIN_IMAGE_BYTES = 2048;
const MAX_PER_POLL = 50;
const MAX_FAILURES = 3;

// ---------------------------------------------------------------- parsing

export interface EmailLink {
  url: string;
  text?: string;
}

export interface EmailAttachment {
  filename: string;
  mime: string;
  data: Uint8Array;
}

export interface ReadEmail {
  /** Message-ID, or a hash of the headers when there is none. */
  key: string;
  /** Subject without `Re:`/`Fwd:` prefixes. */
  title: string;
  /** Cleaned body: forwarded-message headers and signatures removed. Markdown when the email was HTML. */
  body: string;
  /** Distinct http(s) links worth saving, in order, without unsubscribe/tracking/share links. */
  links: EmailLink[];
  /** Words besides the links (anchor text counts). */
  words: number;
  /** Text besides the links, anchor text excluded. */
  note: string;
  /** Who wrote the original: the forwarded `From:` name, or the sender. */
  from?: string;
  attachments: EmailAttachment[];
}

/** Parse a raw RFC 822 message. HTML is kept as is; `readEmail` converts it. */
export function parseEmail(source: Buffer | string): Promise<ParsedMail> {
  return simpleParser(source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true, skipTextLinks: true, keepCidLinks: true });
}

export function cleanSubject(subject: string | undefined): string {
  let s = (subject ?? '').replace(/\s+/g, ' ').trim();
  for (;;) {
    const next = s.replace(/^(?:\[[^\]]{1,20}\]\s*)?(?:re|fwd?|fw|aw|wg|tr|sv|vs)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*/i, '').trim();
    if (next === s) return s;
    s = next;
  }
}

const JUNK_URL = /unsubscribe|list-manage\.com|email-?pref|e?mail[-_]?settings|manage[-_]?(?:subscription|preferences|email)|preference[-_]?cent(?:er|re)|opt-?out|\/track(?:ing)?\/open|\/open\.(?:gif|png|php|aspx)|[?&/]pixel|\/beacon\b/i;
const JUNK_TEXT = /unsubscribe|manage (?:your )?(?:preferences|subscriptions?|email)|update (?:your )?(?:preferences|subscription)|email preferences|view (?:this email |it )?(?:in (?:your |a )?browser|online|as a web ?page)|opt[- ]?out/i;
const SHARE_URL = /^https?:\/\/(?:www\.)?(?:twitter\.com\/(?:intent|share)|x\.com\/intent|facebook\.com\/(?:sharer|share)|linkedin\.com\/(?:shareArticle|sharing)|reddit\.com\/submit|pinterest\.com\/pin\/create|t\.me\/share|api\.whatsapp\.com\/send|wa\.me\/\?)/i;
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)(?:[?#]|$)/i;

export function isUsefulLink(url: string, text?: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (JUNK_URL.test(url) || SHARE_URL.test(url) || IMAGE_URL.test(url)) return false;
  if (text && JUNK_TEXT.test(text)) return false;
  return true;
}

function emailTurndown(): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
  td.addRule('emailLinks', {
    filter: (node) => node.nodeName === 'A',
    replacement: (content, node) => {
      const href = String((node as any).getAttribute('href') ?? '').trim();
      const text = content.replace(/\s+/g, ' ').trim();
      if (!/^https?:\/\//i.test(href)) return text;
      if (!isUsefulLink(href, text)) return JUNK_TEXT.test(text) ? '' : text;
      return text ? `[${text.replace(/[[\]]/g, '')}](${href.replace(/[()\s]/g, encodeURIComponent)})` : '';
    },
  });
  td.addRule('noImages', { filter: 'img', replacement: () => '' });
  td.remove(['script', 'style', 'head', 'title', 'meta', 'iframe', 'form', 'button', 'noscript'] as any);
  return td;
}

export function htmlToMarkdown(html: string): string {
  return emailTurndown()
    .turndown(html)
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\u2060\ufeff\u034f\u00ad]/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const FORWARD_MARKER = /^\s*(?:\\?-+\s*(?:forwarded message|original message)\s*\\?-+|begin forwarded message:?)\s*$/i;
const HEADER_LINE = /^\s*[*_]*(from|date|sent|subject|to|cc|reply-to)[*_]*\s*:/i;
const SENT_FROM = /^\s*(?:sent from my \w+|get outlook for \w+|sent from (?:yahoo )?mail for \w+|sent via .{1,40})\s*$/i;

/** Remove forwarded-message header blocks, `-- ` signatures and "Sent from my iPhone" lines. */
export function cleanBody(text: string): { body: string; forwardedFrom?: string } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let forwardedFrom: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:--|\\--|__)\s*$/.test(line)) break; // signature delimiter
    if (SENT_FROM.test(line)) continue;
    if (FORWARD_MARKER.test(line)) {
      // Skip the header block that follows (From/Date/Subject/To), up to the first blank line.
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      while (j < lines.length && lines[j].trim()) {
        const m = HEADER_LINE.exec(lines[j]);
        if (!m && !/^\s+\S/.test(lines[j])) break;
        if (m?.[1].toLowerCase() === 'from' && !forwardedFrom) forwardedFrom = senderName(lines[j].slice(lines[j].indexOf(':') + 1));
        j++;
      }
      i = j - 1;
      continue;
    }
    out.push(line);
  }
  const body = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { body, forwardedFrom };
}

/** "**Jane Doe** <[jane@x.com](mailto:jane@x.com)>" → "Jane Doe". */
function senderName(raw: string): string | undefined {
  const s = raw
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_\\]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/["']/g, '')
    .trim();
  return s || raw.match(/[\w.+-]+@[\w.-]+/)?.[0] || undefined;
}

const MD_LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const BARE_URL = /https?:\/\/[^\s<>"'()[\]{}]+/g;

function trimUrl(u: string): string {
  return u.replace(/[.,;:!?'"*_]+$/, '');
}

export function extractLinks(body: string): EmailLink[] {
  const found: EmailLink[] = [];
  for (const m of body.matchAll(MD_LINK)) found.push({ url: m[2], text: m[1] });
  const rest = body.replace(MD_LINK, ' ');
  for (const m of rest.matchAll(BARE_URL)) found.push({ url: trimUrl(m[0]) });
  const seen = new Set<string>();
  const out: EmailLink[] = [];
  for (const l of found) {
    if (!isUsefulLink(l.url, l.text)) continue;
    let url: string;
    try {
      url = normalizeUrl(l.url);
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, text: l.text && !/^https?:\/\//i.test(l.text) ? l.text : undefined });
  }
  return out;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const ATTACHMENT_EXT = /\.(pdf|png|jpe?g|gif|webp|avif|heic|mp3|m4a|ogg|oga|opus|wav|flac)$/i;

function pickAttachments(mail: ParsedMail): EmailAttachment[] {
  const out: EmailAttachment[] = [];
  mail.attachments.forEach((a, i) => {
    const mime = (a.contentType ?? '').toLowerCase();
    const filename = a.filename?.trim() || `attachment-${i + 1}.${mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin'}`;
    const wanted = mime === 'application/pdf' || mime.startsWith('image/') || mime.startsWith('audio/') || ATTACHMENT_EXT.test(filename);
    if (!wanted || a.related) return; // `related` = inline newsletter art referenced by the HTML
    const size = a.size ?? a.content.length;
    if (size > MAX_ATTACHMENT_BYTES) return;
    if (mime.startsWith('image/') && size < MIN_IMAGE_BYTES) return; // spacers and logos
    out.push({ filename, mime, data: new Uint8Array(a.content) });
  });
  return out;
}

function firstAddress(mail: ParsedMail): { name?: string; address?: string } {
  return mail.from?.value?.[0] ?? {};
}

/** Turn a parsed message into what gets filed. */
export function readEmail(mail: ParsedMail, opts: { self?: string[] } = {}): ReadEmail {
  const raw = mail.html ? htmlToMarkdown(mail.html) : (mail.text ?? '').trim();
  const { body: cleaned, forwardedFrom } = cleanBody(raw);
  const links = extractLinks(cleaned);
  const plain = cleaned.replace(MD_LINK, (_m, text: string) => (/^https?:\/\//i.test(text) ? ' ' : ` ${text} `)).replace(BARE_URL, ' ');
  const note = cleaned.replace(MD_LINK, ' ').replace(BARE_URL, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  const sender = firstAddress(mail);
  const self = (opts.self ?? []).filter(Boolean).map((s) => s.toLowerCase());
  const fromSelf = !!sender.address && self.includes(sender.address.toLowerCase());
  const key = mail.messageId?.trim()
    || 'sha256:' + createHash('sha256').update([sender.address, mail.date?.toISOString(), mail.subject, raw.slice(0, 2000)].join('\n')).digest('hex');
  return {
    key,
    title: cleanSubject(mail.subject),
    body: cleaned.length > MAX_BODY_CHARS ? cleaned.slice(0, MAX_BODY_CHARS).replace(/\s+\S*$/, '') + '\n\n…' : cleaned,
    links: links.slice(0, MAX_LINKS),
    words: countWords(plain),
    note,
    from: forwardedFrom ?? (fromSelf ? undefined : sender.name?.trim() || sender.address),
    attachments: pickAttachments(mail),
  };
}

// ---------------------------------------------------------------- filing

/** Deterministic UUID (v5-style layout) so re-polling the same message never duplicates. */
export function emailUuid(key: string, part = ''): string {
  const h = createHash('sha256').update(`cabinet-email\n${key}\n${part}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export interface FiledEmail {
  /** The item the email became (a link, a text item, or its first attachment). */
  item: Item | null;
  kind: 'link' | 'text' | 'files' | 'empty';
  links: Item[];
  attachments: Item[];
  /** The message was filed by an earlier poll. */
  duplicate: boolean;
}

const stateKey = (key: string) => `email:msg:${key}`;

/**
 * File one email. Idempotent per Message-ID: every item gets an id derived from it,
 * and a finished message is remembered in library state.
 */
export function fileEmail(ctx: ServerContext, mail: ParsedMail): FiledEmail {
  const cfg = ctx.lib.config.email;
  const e = readEmail(mail, { self: [cfg?.user, cfg?.address ?? ''] });
  const done = ctx.lib.state.get(stateKey(e.key));
  if (done) {
    const item = ctx.lib.index.getSummary(done) ? ctx.lib.read(done) : null;
    return { item, kind: 'text', links: [], attachments: [], duplicate: true };
  }
  const via = 'email';
  const result: FiledEmail = { item: null, kind: 'empty', links: [], attachments: [], duplicate: false };

  const files = () => e.attachments.map((a, i) => ctx.capture.captureFile({
    data: a.data,
    filename: a.filename,
    mime: a.mime,
    via,
    captureId: emailUuid(e.key, `attachment:${i}:${a.filename}`),
    title: e.attachments.length === 1 && !e.body && !e.links.length && e.title ? e.title : undefined,
  }, 'you').item);

  if (e.links.length === 1 && e.words <= MAX_LINK_ONLY_WORDS) {
    const why = e.note && countWords(e.note) && e.note !== e.title ? e.note : undefined;
    const r = ctx.capture.captureUrl({ url: e.links[0].url, title: e.title || undefined, why, via, captureId: emailUuid(e.key) }, 'you');
    result.item = r.item;
    result.kind = 'link';
  } else if (e.body || (!e.attachments.length && e.title)) {
    const r = ctx.capture.captureText({ text: e.body || e.title, title: e.title || undefined, author: e.from, via, captureId: emailUuid(e.key) }, 'you');
    result.item = r.item;
    result.kind = 'text';
    for (const l of e.links) {
      try {
        const link = ctx.capture.captureUrl({ url: l.url, via, captureId: emailUuid(e.key, `link:${l.url}`) }, 'you').item;
        if (link.id === r.item.id) continue;
        ctx.lib.linkItems(r.item.id, link.id, 'you', 'linked in this email');
        result.links.push(link);
      } catch (err) {
        ctx.lib.emit('error-log', err);
      }
    }
  }

  if (e.attachments.length) {
    result.attachments = files();
    if (!result.item) {
      result.item = result.attachments[0];
      result.kind = 'files';
    }
    for (const a of result.attachments) {
      if (a.id === result.item.id) continue;
      try {
        ctx.lib.linkItems(result.item.id, a.id, 'you', 'attached to this email');
      } catch (err) {
        ctx.lib.emit('error-log', err);
      }
    }
  }
  if (result.item) result.item = ctx.lib.read(result.item.id);
  ctx.lib.state.set(stateKey(e.key), result.item?.id ?? '-');
  return result;
}

// ---------------------------------------------------------------- IMAP

export interface ImapSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  mailbox: string;
}

/** The few mailbox operations the poller needs (swappable in tests). */
export interface MailSource {
  unseen(): Promise<number[]>;
  fetch(uid: number): Promise<Buffer | undefined>;
  markSeen(uid: number): Promise<void>;
  close(): Promise<void>;
  /** Drop the connection immediately (shutdown). */
  destroy?(): void;
}

export async function openImap(s: ImapSettings): Promise<MailSource> {
  const client = new ImapFlow({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: { user: s.user, pass: s.pass },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 30_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
  });
  // An unhandled 'error' event would crash the server.
  client.on('error', () => {});
  let lock: { release(): void } | undefined;
  try {
    await client.connect();
    lock = await client.getMailboxLock(s.mailbox || 'INBOX');
  } catch (e) {
    lock?.release();
    client.close();
    throw e;
  }
  return {
    unseen: async () => {
      const r = await client.search({ seen: false }, { uid: true });
      return Array.isArray(r) ? r : [];
    },
    fetch: async (uid) => {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      return msg ? msg.source : undefined;
    },
    markSeen: async (uid) => {
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
    },
    close: async () => {
      lock?.release();
      await client.logout().catch(() => client.close());
    },
    destroy: () => client.close(),
  };
}

/** Readable, secret-free description of an IMAP failure. */
export function describeImapError(e: unknown, s: { host: string; port: number }): string {
  const err = e as { authenticationFailed?: boolean; code?: string; responseText?: string; message?: string };
  if (err?.authenticationFailed || err?.code === 'AUTHENTICATIONFAILED') return 'Sign-in failed. Check the address and app password.';
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(err?.code ?? '')) return `Could not find the mail server ${s.host}.`;
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'ETIMEOUT'].includes(err?.code ?? '')) return `Could not connect to ${s.host}:${s.port}.`;
  if (err?.code === 'NoMailboxSelected' || /mailbox/i.test(err?.responseText ?? '')) return 'Could not open the mailbox. Check the mailbox name.';
  const text = (err?.responseText || err?.message || String(e)).replace(/\s+/g, ' ').slice(0, 200);
  return `Email check failed: ${text}`;
}

// ---------------------------------------------------------------- plugin

export interface EmailStatus {
  enabled: boolean;
  running: boolean;
  address: string;
  user: string;
  host: string;
  port: number;
  secure: boolean;
  mailbox: string;
  intervalMinutes: number;
  lastPoll: string | null;
  lastError: string | null;
  imported: number;
}

export interface PollResult {
  ok: boolean;
  imported: number;
  error?: string;
}

export interface EmailOptions {
  open?: (s: ImapSettings) => Promise<MailSource>;
}

const IMPORTED_KEY = 'email:imported';

export function emailStatusFromConfig(ctx: ServerContext): EmailStatus {
  const c = ctx.lib.config.email ?? ({} as ServerContext['lib']['config']['email']);
  return {
    enabled: !!c.enabled,
    running: false,
    address: c.address?.trim() || c.user || '',
    user: c.user ?? '',
    host: c.host ?? '',
    port: c.port ?? 993,
    secure: c.secure ?? true,
    mailbox: c.mailbox || 'INBOX',
    intervalMinutes: c.intervalMinutes ?? 5,
    lastPoll: null,
    lastError: null,
    imported: Number(ctx.lib.state.get(IMPORTED_KEY) ?? 0) || 0,
  };
}

/** Polls every `email.intervalMinutes`; Settings changes and library restores take effect without a restart. */
export async function emailPlugin(ctx: ServerContext, options: EmailOptions = {}): Promise<() => Promise<void>> {
  const open = options.open ?? openImap;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let closed = false;
  let signature = '';
  let lastPoll: string | null = null;
  let lastError: string | null = null;
  let inflight: Promise<PollResult> | undefined;
  let source: MailSource | undefined;
  const failures = new Map<string, number>();

  const settings = (): { s?: ImapSettings; interval: number; reason?: string } => {
    const c = ctx.lib.config.email;
    const interval = Math.max(1, Math.min(24 * 60, Number(c?.intervalMinutes) || 5));
    if (!c?.enabled) return { interval, reason: 'Email capture is off.' };
    const pass = ctx.auth.secrets.imapPassword;
    if (!c.host?.trim() || !c.user?.trim()) return { interval, reason: 'Enter the IMAP server and email address to start email capture.' };
    if (!pass) return { interval, reason: 'Save an app password to start email capture.' };
    return { interval, s: { host: c.host.trim(), port: Number(c.port) || 993, secure: c.secure !== false, user: c.user.trim(), pass, mailbox: c.mailbox?.trim() || 'INBOX' } };
  };

  const pollOnce = async (): Promise<PollResult> => {
    const { s, reason } = settings();
    if (!s) return { ok: false, imported: 0, error: reason };
    let imported = 0;
    let error: string | undefined;
    try {
      source = await open(s);
      const uids = (await source.unseen()).sort((a, b) => a - b).slice(0, MAX_PER_POLL);
      for (const uid of uids) {
        if (closed) break;
        const failKey = `${s.host}|${s.user}|${s.mailbox}|${uid}`;
        try {
          const raw = await source.fetch(uid);
          if (!raw) continue;
          const filed = fileEmail(ctx, await parseEmail(raw));
          if (!filed.duplicate && filed.item) {
            imported++;
            ctx.lib.state.set(IMPORTED_KEY, String((Number(ctx.lib.state.get(IMPORTED_KEY) ?? 0) || 0) + 1));
          }
          await source.markSeen(uid);
          failures.delete(failKey);
        } catch (e) {
          // One bad message never stops the batch. After a few tries it is marked
          // read so it does not fail on every poll; it stays in the mailbox.
          ctx.lib.emit('error-log', e);
          const n = (failures.get(failKey) ?? 0) + 1;
          failures.set(failKey, n);
          error ??= `Could not file a message (${(e as Error)?.message?.slice(0, 120) ?? 'unknown error'}).`;
          if (n >= MAX_FAILURES) {
            failures.delete(failKey);
            await source.markSeen(uid).catch(() => {});
          }
        }
      }
    } catch (e) {
      error = closed ? undefined : describeImapError(e, s);
    } finally {
      const old = source;
      source = undefined;
      await old?.close().catch(() => {});
    }
    lastPoll = new Date().toISOString();
    lastError = error ?? null;
    return error ? { ok: false, imported, error } : { ok: true, imported };
  };

  const poll = (): Promise<PollResult> => {
    if (closed) return Promise.resolve({ ok: false, imported: 0, error: 'Cabinet is shutting down.' });
    inflight ??= pollOnce().finally(() => {
      inflight = undefined;
    });
    return inflight;
  };

  const schedule = (minutes: number) => {
    clearTimeout(timer);
    if (closed || !running) return;
    timer = setTimeout(() => {
      void poll().finally(() => schedule(settings().interval));
    }, minutes * 60_000);
    timer.unref?.();
  };

  const refresh = (force = false) => {
    if (closed) return;
    const { s, interval, reason } = settings();
    const next = createHash('sha256').update(JSON.stringify([s, interval, reason])).digest('hex');
    if (!force && next === signature) return;
    signature = next;
    clearTimeout(timer);
    running = !!s;
    if (!s) {
      lastError = ctx.lib.config.email?.enabled ? reason ?? null : null;
      return;
    }
    lastError = null;
    // Poll now in the background; the next one follows after the interval.
    void poll().finally(() => schedule(interval));
  };

  const previousConfig = ctx.extras.onConfigChanged;
  const previousReopen = ctx.extras.onReopen;
  ctx.extras.email = {
    status: (): EmailStatus => ({ ...emailStatusFromConfig(ctx), running, lastPoll, lastError }),
    poll,
  };
  ctx.extras.onConfigChanged = async () => {
    await previousConfig?.();
    refresh();
  };
  ctx.extras.onReopen = async () => {
    await previousReopen?.();
    failures.clear();
    refresh(true);
  };
  refresh(true);
  return async () => {
    closed = true;
    running = false;
    clearTimeout(timer);
    source?.destroy?.();
    await inflight?.catch(() => {});
    if (ctx.extras.email?.poll === poll) delete ctx.extras.email;
    ctx.extras.onConfigChanged = previousConfig;
    ctx.extras.onReopen = previousReopen;
  };
}
