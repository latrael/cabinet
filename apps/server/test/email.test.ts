import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { blockOutboundNetwork, buildContext } from '../src/server.ts';
import { createApp } from '../src/app.ts';
import type { ServerContext } from '../src/context.ts';
import { cleanBody, cleanSubject, emailPlugin, emailUuid, fileEmail, parseEmail, readEmail, type MailSource } from '../src/email.ts';
import { SAMPLE, tempSample } from '../../../packages/core/test/helpers.ts';

// No real IMAP and no outbound HTTP: link extraction jobs fail fast offline.
beforeAll(() => blockOutboundNetwork());

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const clean of cleanups.reverse()) await clean();
  cleanups = [];
});

async function setup() {
  const temp = tempSample();
  const ctx = await buildContext({ library: temp.dir, git: false, watch: false, quiet: true });
  cleanups.push(temp.cleanup, async () => {
    await ctx.jobs.idle();
    await ctx.lib.close();
  });
  return ctx;
}

const total = (ctx: ServerContext) => ctx.lib.index.list({ limit: 1 }).total;

function message(headers: Record<string, string>, body: string): string {
  const h = { From: 'Me <me@example.org>', To: 'cabinet.inbox@gmail.com', Date: 'Tue, 15 Dec 2026 09:00:00 +0000', 'MIME-Version': '1.0', ...headers };
  return Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n' + body.replace(/\r?\n/g, '\r\n');
}

const FORWARDED_LINK = message(
  { Subject: 'Fwd: The quiet power of small rooms', 'Message-ID': '<fwd-link-1@mail.gmail.com>', 'Content-Type': 'text/plain; charset=utf-8' },
  `---------- Forwarded message ---------
From: Jane Writer <jane@news.example.com>
Date: Mon, Dec 14, 2026 at 8:00 AM
Subject: The quiet power of small rooms
To: <me@example.org>

https://blog.example.com/small-rooms?utm_source=newsletter&utm_medium=email

--
Sent from my iPhone
`,
);

const NEWSLETTER_HTML = `<html><head><style>p{color:red}</style></head><body>
<p><a href="https://news.example.com/view/123">View this email in your browser</a></p>
<h1>Weekly digest</h1>
<p>This week we looked at three ideas about how rooms shape the way people think, work and rest.
Each piece below is worth a slow read on a quiet afternoon.</p>
<ul>
<li><a href="https://essays.example.com/acoustics?utm_campaign=weekly">Room acoustics for everyone</a>: why soft surfaces matter.</li>
<li><a href="https://essays.example.com/light">Light and attention</a>: the case for warm lamps.</li>
<li><a href="https://video.example.com/watch/42">A short film about libraries</a></li>
<li><a href="https://essays.example.com/light">Light and attention (again)</a></li>
</ul>
<p><a href="https://twitter.com/intent/tweet?url=https://essays.example.com/light">Share on Twitter</a>
<a href="mailto:editor@news.example.com">Write to us</a></p>
<img src="https://news.example.com/open.gif?id=abc" width="1" height="1">
<p><a href="https://example.us1.list-manage.com/unsubscribe?u=1&id=2">Unsubscribe</a> |
<a href="https://news.example.com/account/email-preferences">Update your preferences</a></p>
</body></html>`;

const NEWSLETTER = message(
  { Subject: 'Weekly digest #12', From: 'Rooms Weekly <hello@news.example.com>', 'Message-ID': '<digest-12@news.example.com>', 'Content-Type': 'multipart/alternative; boundary="b1"' },
  `--b1
Content-Type: text/plain; charset=utf-8

Plain version.

--b1
Content-Type: text/html; charset=utf-8

${NEWSLETTER_HTML}
--b1--
`,
);

function withAttachment(opts: { subject: string; id: string; text: string; filename: string; mime: string; data: Buffer }): string {
  const b64 = opts.data.toString('base64').replace(/.{76}/g, '$&\n');
  return message(
    { Subject: opts.subject, 'Message-ID': opts.id, 'Content-Type': 'multipart/mixed; boundary="mix"' },
    `--mix
Content-Type: text/plain; charset=utf-8

${opts.text}
--mix
Content-Type: ${opts.mime}; name="${opts.filename}"
Content-Disposition: attachment; filename="${opts.filename}"
Content-Transfer-Encoding: base64

${b64}
--mix--
`,
  );
}

describe('parsing helpers', () => {
  test('subjects lose reply and forward prefixes', () => {
    expect(cleanSubject('Fwd: Re: FW: Hello there')).toBe('Hello there');
    expect(cleanSubject('[list] Re: Notes')).toBe('Notes');
    expect(cleanSubject('Regarding the plan')).toBe('Regarding the plan');
    expect(cleanSubject(undefined)).toBe('');
  });

  test('forward headers and signatures are stripped', () => {
    const { body, forwardedFrom } = cleanBody('My note.\n\n\\---------- Forwarded message ---------\nFrom: **Jane** <jane@x.com>\nDate: today\nSubject: Hi\nTo: me\n\nThe real text.\n\n-- \nSignature');
    expect(body).toBe('My note.\n\nThe real text.');
    expect(forwardedFrom).toBe('Jane');
  });

  test('message ids give stable UUIDs', () => {
    const a = emailUuid('<x@y>');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(emailUuid('<x@y>')).toBe(a);
    expect(emailUuid('<x@y>', 'link')).not.toBe(a);
  });

  test('newsletter links skip unsubscribe, preferences, share, mailto and pixels', async () => {
    const e = readEmail(await parseEmail(NEWSLETTER));
    expect(e.links.map((l) => l.url)).toEqual([
      'https://essays.example.com/acoustics',
      'https://essays.example.com/light',
      'https://video.example.com/watch/42',
    ]);
    expect(e.body).toContain('Weekly digest');
    expect(e.body).not.toMatch(/unsubscribe|list-manage|open\.gif|View this email/i);
    expect(e.from).toBe('Rooms Weekly');
  });
});

describe('fileEmail', () => {
  test('a forwarded single link becomes a link item with the URL extracted', async () => {
    const ctx = await setup();
    const r = fileEmail(ctx, await parseEmail(FORWARDED_LINK));
    expect(r.kind).toBe('link');
    expect(r.duplicate).toBe(false);
    const item = r.item!;
    expect(item.type).toBe('link');
    expect((item.frontmatter.source as any)?.url).toBe('https://blog.example.com/small-rooms');
    expect(item.title).toBe('The quiet power of small rooms');
    expect(item.frontmatter.captured_via).toBe('email');
    expect(item.id).toBe(emailUuid('<fwd-link-1@mail.gmail.com>'));
  });

  test('a newsletter becomes a text item with each link filed and linked', async () => {
    const ctx = await setup();
    const before = total(ctx);
    const r = fileEmail(ctx, await parseEmail(NEWSLETTER));
    expect(r.kind).toBe('text');
    const item = r.item!;
    expect(item.type).toBe('text');
    expect(item.title).toBe('Weekly digest #12');
    expect(item.frontmatter.captured_via).toBe('email');
    expect(item.body).toContain('three ideas about how rooms shape');
    expect(r.links).toHaveLength(3);
    expect(total(ctx)).toBe(before + 4);
    for (const link of r.links) {
      expect(link.frontmatter.captured_via).toBe('email');
      expect(item.body).toContain(`[[${link.slug}]]: linked in this email`);
      expect(ctx.lib.index.backlinks(link.id).some((b) => b.sourceId === item.id)).toBe(true);
    }
    expect(ctx.capture.findByUrl('https://example.us1.list-manage.com/unsubscribe?u=1&id=2')).toBeNull();
    expect(ctx.capture.findByUrl('https://news.example.com/account/email-preferences')).toBeNull();
  });

  test('attachments are filed as their own items and linked from the email', async () => {
    const ctx = await setup();
    const pdf = readFileSync(join(SAMPLE, 'attachments/2026/07/01j2-room-acoustics-primer.pdf'));
    const r = fileEmail(ctx, await parseEmail(withAttachment({
      subject: 'Fwd: Acoustics primer for the studio',
      id: '<pdf-1@example.org>',
      text: 'Here is the primer we talked about. It covers absorption, diffusion and the basics of treating a small room so it sounds calmer for recording and for long conversations.',
      filename: 'primer.pdf',
      mime: 'application/pdf',
      data: pdf,
    })));
    expect(r.kind).toBe('text');
    expect(r.attachments).toHaveLength(1);
    const att = r.attachments[0];
    expect(att.type).toBe('pdf');
    expect(att.frontmatter.captured_via).toBe('email');
    expect(r.item!.body).toContain(`[[${att.slug}]]: attached to this email`);

    // An email that is only a photo becomes the photo, titled with the subject.
    const png = readFileSync(join(SAMPLE, 'attachments/2026/06/01hy-paper-lamp.png'));
    const photo = fileEmail(ctx, await parseEmail(withAttachment({ subject: 'Lamp idea', id: '<png-1@example.org>', text: '', filename: 'lamp.png', mime: 'image/png', data: png })));
    expect(photo.kind).toBe('files');
    expect(photo.item!.type).toBe('image');
    expect(photo.item!.title).toBe('Lamp idea');
  });

  test('the same Message-ID is never filed twice', async () => {
    const ctx = await setup();
    const first = fileEmail(ctx, await parseEmail(NEWSLETTER));
    const after = total(ctx);
    const again = fileEmail(ctx, await parseEmail(NEWSLETTER));
    expect(again.duplicate).toBe(true);
    expect(again.item!.id).toBe(first.item!.id);
    expect(total(ctx)).toBe(after);

    const link = fileEmail(ctx, await parseEmail(FORWARDED_LINK));
    const linkAgain = fileEmail(ctx, await parseEmail(FORWARDED_LINK.replace('Fwd: ', 'Fwd: Fwd: ')));
    expect(linkAgain.duplicate).toBe(true);
    expect(linkAgain.item!.id).toBe(link.item!.id);
    expect(total(ctx)).toBe(after + 1);
  });
});

describe('email plugin', () => {
  function fakeMailbox(messages: Record<number, string | Error>) {
    const seen = new Set<number>();
    let opened = 0;
    const source: MailSource = {
      unseen: async () => Object.keys(messages).map(Number).filter((u) => !seen.has(u)),
      fetch: async (uid) => {
        const m = messages[uid];
        if (m instanceof Error) throw m;
        return Buffer.from(m);
      },
      markSeen: async (uid) => {
        seen.add(uid);
      },
      close: async () => {},
    };
    return { seen, opens: () => opened, open: async () => (opened++, source) };
  }

  test('polls, files, marks read, survives a bad message and reports status', async () => {
    const ctx = await setup();
    const box = fakeMailbox({ 1: FORWARDED_LINK, 2: new Error('broken message'), 3: NEWSLETTER });
    const stop = await emailPlugin(ctx, { open: box.open });
    cleanups.push(stop);
    const app = createApp(ctx);
    const token = ctx.auth.createToken('email-tests').token;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await app.request(`http://localhost/api/settings${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(res.status).toBe(200);
      return res.json() as Promise<any>;
    };

    let view = await call('');
    expect(view.email).toMatchObject({ enabled: false, running: false, host: 'imap.gmail.com', port: 993, mailbox: 'INBOX', imported: 0, lastPoll: null });
    expect(view.secrets.imapPassword).toBe(false);
    expect(box.opens()).toBe(0);

    view = await call('', 'PUT', { email: { enabled: true, user: 'cabinet.inbox@gmail.com' } });
    expect(view.email).toMatchObject({ enabled: true, running: false, address: 'cabinet.inbox@gmail.com' });
    expect(view.email.lastError).toMatch(/app password/);

    view = await call('/secrets', 'PUT', { imapPassword: 'abcd efgh ijkl mnop' });
    expect(view.secrets.imapPassword).toBe(true);
    expect(ctx.auth.secrets.imapPassword).toBe('abcdefghijklmnop');
    expect(view.email.running).toBe(true);

    // Saving the password started a poll; this joins or follows it.
    const result = await call('/email/poll', 'POST');
    expect(result.imported).toBeGreaterThanOrEqual(0);
    const status = ctx.extras.email.status();
    expect(status.imported).toBe(2);
    expect(status.lastPoll).toBeTruthy();
    expect([...box.seen].sort()).toEqual([1, 3]);
    expect(ctx.lib.read(emailUuid('<fwd-link-1@mail.gmail.com>')).type).toBe('link');

    // The broken message stays unread until it has failed three times, then is skipped.
    let polls = 0;
    while (!box.seen.has(2) && polls++ < 3) {
      const again = await call('/email/poll', 'POST');
      expect(again).toMatchObject({ ok: false, imported: 0 });
      expect(again.error).toMatch(/broken message/);
    }
    expect(box.seen.has(2)).toBe(true);
    const clean = await call('/email/poll', 'POST');
    expect(clean).toEqual({ ok: true, imported: 0 });
    expect((await call('')).email).toMatchObject({ imported: 2, lastError: null, running: true });
  });

  test('connection failures are reported without secrets', async () => {
    const ctx = await setup();
    ctx.lib.saveConfig({ ...ctx.lib.config, email: { ...ctx.lib.config.email, enabled: true, user: 'me@gmail.com' } });
    ctx.auth.secrets.imapPassword = 'hunter2hunter2';
    const stop = await emailPlugin(ctx, { open: async () => { throw Object.assign(new Error('Invalid credentials'), { authenticationFailed: true }); } });
    cleanups.push(stop);
    const r = await ctx.extras.email.poll();
    expect(r).toEqual({ ok: false, imported: 0, error: 'Sign-in failed. Check the address and app password.' });
    expect(ctx.extras.email.status().lastError).toBe(r.error);
    expect(JSON.stringify(ctx.extras.email.status())).not.toContain('hunter2');
  });
});
