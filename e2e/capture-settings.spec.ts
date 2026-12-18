import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startServer } from '../apps/server/src/server.ts';
import { blockInternet, tempLibrary } from './helpers.ts';

// Settings → Capture: the address the phone uses, a device token that fills the Shortcut steps,
// email settings, the bookmarklet, and the bookmarklet's /capture popup.
// CAPTURE_SHOTS=<dir> also saves desktop and phone-width screenshots of the page there.
const BASE = 'https://cabinet.example-tailnet.ts.net';

test('Capture settings: address, device token in the Shortcut steps, email, bookmarklet', async ({ page }) => {
  const lib = tempLibrary();
  const srv = await startServer({ library: lib.dir, port: 0, quiet: true, watch: false, git: false });
  try {
    await blockInternet(page);
    await page.goto(srv.url + '/settings');
    await page.getByTestId('capture-settings-link').click();
    await expect(page).toHaveURL(/\/settings\/capture$/);
    const steps = page.getByTestId('shortcut-steps');
    await expect(steps).toContainText('Bearer <device token>');
    await expect(page.getByTestId('shortcuts-need-token')).toBeVisible();

    // On 127.0.0.1 the page warns that a phone can't reach it, until the Tailscale address is set.
    await expect(page.getByTestId('loopback-warning')).toBeVisible();
    await page.getByLabel('Cabinet address').fill(BASE + '/');
    await expect(page.getByTestId('loopback-warning')).toHaveCount(0);
    await expect(steps).toContainText(`${BASE}/api/capture`);
    await expect(page.getByTestId('capture-qr')).toHaveAttribute('aria-label', `QR code for ${BASE}/settings/capture`);

    // Add a device: the token is shown once and fills in the Shortcut steps.
    const devices = page.locator('#devices');
    await expect(devices.getByText('No devices yet.')).toBeVisible();
    await devices.getByLabel('Device name').fill('iPhone');
    await devices.getByRole('button', { name: 'Add device' }).click();
    const shown = page.getByTestId('new-device-token');
    await expect(shown).toContainText('iPhone');
    const token = (await shown.locator('pre').textContent())!.trim();
    expect(token).toMatch(/^cabd_/);
    await expect(devices.getByTestId('device-row').filter({ hasText: 'iPhone' })).toContainText('never used');
    await expect(page.getByTestId('shortcuts-need-token')).toHaveCount(0);
    for (const recipe of ['recipe-share', 'recipe-thought', 'recipe-voice']) await expect(page.getByTestId(recipe)).toContainText(`Bearer ${token}`);
    await page.getByTestId('recipe-thought').getByRole('button', { name: 'Copy Authorization header value' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`Bearer ${token}`);
    await expect(page.getByTestId('recipe-share')).toContainText('yyyyMMdd-HHmm-ssSS-SSS0-000000000000');

    // What the Shortcuts send works: the date-based Idempotency-Key is accepted and dedupes.
    const send = (body: unknown, key?: string) =>
      fetch(srv.url + '/api/capture', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
        body: JSON.stringify(body),
      });
    const key = '20261218-1430-0512-5120-000000000000';
    const first = await send({ text: 'Saved from the Share Sheet' }, key);
    expect(first.status).toBe(201);
    const again = await send({ text: 'Saved from the Share Sheet' }, key);
    expect(again.status).toBe(200);
    expect((await again.json()).item.id).toBe((await first.json()).item.id);
    expect((await send({ text: 'A dictated thought', kind: 'thought' })).status).toBe(201);
    const form = new FormData();
    form.append('file', new Blob(['voice'], { type: 'audio/m4a' }), 'memo.m4a');
    const memo = await fetch(srv.url + '/api/capture', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
    expect(memo.status).toBe(201);

    // Email settings save to the library config; the password only reports "saved".
    const email = page.locator('#email');
    await email.getByLabel('Forwarding address').fill('me+cabinet@example.com');
    await email.getByLabel('Email address', { exact: true }).fill('me@example.com');
    await email.getByLabel('IMAP server').fill('imap.example.com');
    await email.getByLabel('Check every', { exact: true }).fill('10');
    await email.getByRole('button', { name: 'Save email settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Settings saved' })).toBeVisible();
    expect(srv.ctx.lib.config.email).toMatchObject({ enabled: false, address: 'me+cabinet@example.com', user: 'me@example.com', host: 'imap.example.com', intervalMinutes: 10 });
    await expect(email.getByRole('button', { name: 'Copy email address' })).toBeVisible();
    await email.getByPlaceholder('For Gmail, an app password').fill('app-password-for-test');
    await email.locator('label').filter({ hasText: 'App password' }).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(email.getByPlaceholder('••••••••  (saved)')).toBeVisible();
    await expect(page.getByTestId('email-status')).toBeVisible();

    // The bookmarklet opens <base>/capture with the page's address and title.
    const href = await page.getByTestId('bookmarklet').getAttribute('href');
    expect(href).toMatch(/^javascript:/);
    expect(href).toContain(`"${BASE}/capture"`);
    expect(href).toContain('encodeURIComponent(location.href)');

    // The address survives a reload (it is stored in this browser); the token is not shown again.
    await page.reload();
    await expect(page.getByLabel('Cabinet address')).toHaveValue(BASE);
    await expect(page.getByTestId('new-device-token')).toHaveCount(0);
    await expect(devices.getByTestId('device-row').filter({ hasText: 'iPhone' })).toContainText('last used');

    const dir = process.env.CAPTURE_SHOTS;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      await devices.getByLabel('Device name').fill('iPad');
      await devices.getByRole('button', { name: 'Add device' }).click();
      await expect(page.getByTestId('new-device-token')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: join(dir, 'capture-desktop.png'), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(dir, 'capture-390.png'), fullPage: true });
      await page.screenshot({ path: join(dir, 'capture-390-top.png') });
    }
  } finally {
    await srv.close();
    lib.cleanup();
  }
});

test('Bookmarklet popup: /capture saves the page and says so', async ({ page }) => {
  const lib = tempLibrary();
  const srv = await startServer({ library: lib.dir, port: 0, quiet: true, watch: false, git: false });
  try {
    await blockInternet(page);
    const url = 'http://127.0.0.1:9/an-article-to-keep';
    await page.goto(`${srv.url}/capture?url=${encodeURIComponent(url)}&title=${encodeURIComponent('An article to keep')}`);
    await expect(page.getByTestId('quick-capture')).toContainText('Saved');
    await expect(page.getByTestId('quick-capture')).toContainText('An article to keep');
    const list = await (await fetch(srv.url + '/api/items?limit=50')).json();
    expect(JSON.stringify(list)).toContain('An article to keep');
  } finally {
    await srv.close();
    lib.cleanup();
  }
});
