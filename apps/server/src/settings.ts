import { randomInt } from 'node:crypto';
import { Hono } from 'hono';
import { deepMerge, defaultLibraryPath, setDefaultLibraryPath, type LibraryConfig } from '@cabinet/core';
import type { ServerContext, Vars } from './context.ts';

/** Settings never return secrets, only whether they are set. */
export function settingsRoutes(ctx: ServerContext) {
  const r = new Hono<Vars>();

  const view = async () => {
    const s = ctx.auth.secrets;
    return {
      config: ctx.lib.config,
      libraryPath: ctx.lib.root,
      defaultLibraryPath: defaultLibraryPath(),
      secrets: {
        passphrase: !!s.passphraseHash,
        anthropicKey: !!s.anthropicKey,
        openaiKey: !!s.openaiKey,
        telegramToken: !!s.telegramToken,
        imapPassword: !!s.imapPassword,
      },
      tokens: ctx.auth.listTokens(),
      devices: ctx.auth.listDevices(),
      telegram: ctx.extras.telegram?.status?.() ?? { running: false },
      email: ctx.extras.email?.status?.() ?? emailFallback(),
      transcription: ctx.transcriber ? await ctx.transcriber.available() : { ok: false, reason: 'not configured' },
      jobs: { pending: ctx.jobs.pending, failures: ctx.jobs.failures.slice(0, 10) },
      version: ctx.version,
      mcp: { httpUrl: '/mcp', stdio: 'cabinet mcp' },
    };
  };

  // Shown when the email plugin is not loaded (tests, `cabinet serve` without integrations).
  const emailFallback = () => {
    const e = ctx.lib.config.email;
    return {
      enabled: !!e?.enabled, running: false, address: e?.address?.trim() || e?.user || '', user: e?.user ?? '', host: e?.host ?? '',
      port: e?.port ?? 993, secure: e?.secure ?? true, mailbox: e?.mailbox || 'INBOX', intervalMinutes: e?.intervalMinutes ?? 5,
      lastPoll: null, lastError: null, imported: Number(ctx.lib.state.get('email:imported') ?? 0) || 0,
    };
  };

  const localOnly = (via: string) => {
    if (via !== 'local') throw new Error('This setting can only be changed from the computer running Cabinet');
  };

  r.get('/', async (c) => c.json(await view()));
  r.get('/telegram', (c) => c.json({
    ...(ctx.extras.telegram?.status?.() ?? { running: false }),
    allowedChats: ctx.lib.config.telegram.allowedChats,
  }));

  r.put('/', async (c) => {
    const patch = await c.req.json<Partial<LibraryConfig>>();
    if (patch.server && c.get('via') !== 'local') return c.json({ error: 'forbidden', message: 'Remote access settings can only be changed locally' }, 403);
    const next = deepMerge(ctx.lib.config, patch);
    ctx.lib.saveConfig(next);
    await ctx.extras.onConfigChanged?.();
    return c.json(await view());
  });

  r.put('/secrets', async (c) => {
    const b = await c.req.json<{ anthropicKey?: string | null; openaiKey?: string | null; telegramToken?: string | null; imapPassword?: string | null }>();
    for (const k of ['anthropicKey', 'openaiKey', 'telegramToken', 'imapPassword'] as const) {
      if (b[k] === undefined) continue;
      if (b[k] === null || b[k] === '') delete ctx.auth.secrets[k];
      // Gmail shows app passwords in groups of four ("abcd efgh ijkl mnop"); IMAP wants them without spaces.
      else ctx.auth.secrets[k] = k === 'imapPassword' && /^\s*[a-z]{4}(?: [a-z]{4}){3}\s*$/i.test(String(b[k])) ? String(b[k]).replace(/\s+/g, '') : String(b[k]).trim();
    }
    ctx.auth.save();
    await ctx.extras.onConfigChanged?.();
    return c.json(await view());
  });

  r.post('/passphrase', async (c) => {
    try {
      localOnly(c.get('via'));
      const { passphrase } = await c.req.json<{ passphrase: string | null }>();
      ctx.auth.setPassphrase(passphrase);
      return c.json(await view());
    } catch (e) {
      return c.json({ error: 'bad_request', message: (e as Error).message }, 400);
    }
  });

  r.post('/tokens', async (c) => {
    const { name, scopes } = await c.req.json<{ name: string; scopes?: string[] }>();
    const t = ctx.auth.createToken(name || 'agent', { scopes });
    return c.json({ ...t, note: 'Copy this token now. It is shown only once.' });
  });

  r.delete('/tokens/:id', async (c) => {
    ctx.auth.revokeToken(c.req.param('id'));
    return c.json(await view());
  });

  r.get('/devices', (c) => c.json({ devices: ctx.auth.listDevices() }));

  r.post('/devices', async (c) => {
    const { name } = await c.req.json<{ name?: string }>().catch(() => ({ name: undefined }));
    const t = ctx.auth.createDeviceToken(typeof name === 'string' ? name : '');
    return c.json({ ...t, note: 'Copy this token now. It is shown only once.' });
  });

  r.delete('/devices/:id', async (c) => {
    ctx.auth.revokeToken(c.req.param('id'), 'device');
    return c.json(await view());
  });

  r.post('/telegram/pair', async (c) => {
    const code = String(randomInt(100000, 999999));
    ctx.auth.secrets.telegramPairing = { code, expires: Date.now() + 10 * 60_000 };
    ctx.auth.save();
    return c.json({ code, expiresInMinutes: 10 });
  });

  r.delete('/telegram/chats/:chat', async (c) => {
    const id = Number(c.req.param('chat'));
    const cfg = ctx.lib.config;
    cfg.telegram.allowedChats = cfg.telegram.allowedChats.filter((x) => x !== id);
    ctx.lib.saveConfig(cfg);
    return c.json(await view());
  });

  r.post('/email/poll', async (c) => {
    const email = ctx.extras.email as { poll?: () => Promise<{ ok: boolean; imported: number; error?: string }> } | undefined;
    if (!email?.poll) return c.json({ ok: false, imported: 0, error: 'Email capture is not available in this Cabinet.' });
    return c.json(await email.poll());
  });

  r.put('/library-path', async (c) => {
    try {
      localOnly(c.get('via'));
      const { path } = await c.req.json<{ path: string }>();
      if (!path?.trim()) throw new Error('Path required');
      setDefaultLibraryPath(path.trim());
      return c.json({ ok: true, restartRequired: true, path: path.trim() });
    } catch (e) {
      return c.json({ error: 'bad_request', message: (e as Error).message }, 400);
    }
  });

  r.get('/git/log', async (c) => c.json({ commits: (await ctx.lib.git?.log(30)) ?? [] }));
  r.post('/git/commit', async (c) => {
    await ctx.lib.git?.flush();
    return c.json({ ok: true });
  });

  return r;
}
