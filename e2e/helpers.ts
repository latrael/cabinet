import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

export const ROOT = new URL('..', import.meta.url).pathname;
export const SHOTS = join(ROOT, 'docs/screenshots');

/**
 * Save a documentation screenshot to docs/screenshots. Transient notifications (`role=status`)
 * are hidden unless `keepStatus` is set.
 */
export function shot(page: Page, name: string, opts: { keepStatus?: boolean } = {}) {
  return page.screenshot({ path: join(SHOTS, name), style: opts.keepStatus ? '' : '[role="status"] { visibility: hidden !important; }' });
}

export function tempLibrary(): { dir: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'cabinet-e2e-'));
  const dir = join(base, 'Cabinet');
  cpSync(join(ROOT, 'sample-library'), dir, { recursive: true });
  return { dir, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

export interface ServerHandle {
  url: string;
  port: number;
  proc: ChildProcess;
  stop: () => Promise<void>;
}

/** A TCP port that is free on 127.0.0.1 right now (the OS picks it). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

/**
 * Start Cabinet as a real child process with outbound internet blocked, on a free port unless
 * `port` is given (a restart reusing its old port). Specs never share fixed ports, so e2e runs
 * in several worktrees at once cannot reach each other's servers; and the server that answers
 * is checked to be this one, serving `library`.
 */
export async function startCabinet(library: string, port?: number, opts: { ai?: boolean } = {}): Promise<ServerHandle> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await launch(library, port ?? (await freePort()), opts);
    } catch (e) {
      // Another process took a picked port between picking and binding: pick again.
      if (port !== undefined || attempt >= 3 || !(e instanceof PortTakenError)) throw e;
    }
  }
}

class PortTakenError extends Error {}

async function launch(library: string, port: number, opts: { ai?: boolean }): Promise<ServerHandle> {
  const args = [join(ROOT, 'apps/cli/src/main.ts'), 'start', '--library', library, '--port', String(port), '--no-telegram', '--quiet'];
  if (!opts.ai) args.push('--no-ai');
  const proc = spawn(process.execPath, args, {
    env: { ...process.env, CABINET_BLOCK_NETWORK: '1', CABINET_APP_CONFIG: join(library, '..', 'app.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout!.on('data', (d) => (log += d));
  proc.stderr!.on('data', (d) => (log += d));
  const url = `http://127.0.0.1:${port}`;
  const stop = () =>
    new Promise<void>((resolve) => {
      if (proc.exitCode !== null) return resolve();
      proc.once('exit', () => resolve());
      proc.kill('SIGTERM');
    });
  const start = Date.now();
  for (;;) {
    if (proc.exitCode !== null) throw new (/EADDRINUSE/.test(log) ? PortTakenError : Error)('Cabinet exited:\n' + log);
    try {
      const r = await fetch(url + '/api/health');
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() - start > 20_000) {
      await stop();
      throw new Error('Cabinet did not start:\n' + log);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  // Something answered: make sure it is this server and not one another run left on the port.
  const settings = (await (await fetch(url + '/api/settings')).json()) as { libraryPath?: string };
  if (!settings.libraryPath || realpathSync(settings.libraryPath) !== realpathSync(library)) {
    await stop();
    throw new PortTakenError(`Port ${port} is served by another Cabinet (${settings.libraryPath}), not this test's library`);
  }
  return { url, port, proc, stop };
}

/** Simulate ⌘V with a URL or text when nothing is focused. */
export async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

export async function pasteFile(page: Page, path: string, name: string, type: string) {
  const b64 = readFileSync(path).toString('base64');
  await page.evaluate(
    ({ b64, name, type }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], name, { type }));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    { b64, name, type },
  );
}

export async function apiGet(base: string, path: string) {
  const r = await fetch(base + path);
  return r.json();
}

/** Block every request that isn't to our local servers (the browser side of "offline"). */
export async function blockInternet(page: Page) {
  await page.context().route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort('internetdisconnected'));
}
