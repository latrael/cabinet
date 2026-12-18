import { expect, test } from '@playwright/test';
import { startServer } from '../apps/server/src/server.ts';
import { blockInternet, tempLibrary } from './helpers.ts';

// Settings → Capture → Devices: create a device token (shown once), use it to capture,
// see lastUsed in the list, then revoke it.
test('Devices settings: add, show once, capture as you, revoke', async ({ page }) => {
  const lib = tempLibrary();
  const srv = await startServer({ library: lib.dir, port: 0, quiet: true, watch: false, git: false });
  try {
    await blockInternet(page);
    await page.goto(srv.url + '/settings/capture');
    const section = page.locator('#devices');
    await expect(section.getByText('No devices yet.')).toBeVisible();

    await section.getByLabel('Device name').fill('MacBook Air');
    await section.getByRole('button', { name: 'Add device' }).click();
    const shown = page.getByTestId('new-device-token');
    await expect(shown).toContainText('MacBook Air');
    const token = (await shown.locator('pre').textContent())!.trim();
    expect(token).toMatch(/^cabd_/);
    const row = section.getByTestId('device-row').filter({ hasText: 'MacBook Air' });
    await expect(row).toContainText('never used');

    // Copy button puts the token on the clipboard.
    await shown.getByRole('button', { name: 'Copy' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);

    // The token captures as you.
    const res = await fetch(srv.url + '/api/capture', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Saved from the Mac' }),
    });
    expect(res.status).toBe(201);
    expect((await res.json()).item.frontmatter.captured_via).toBe('device');

    await page.reload();
    // The token is not shown again after reload.
    await expect(page.getByTestId('new-device-token')).toHaveCount(0);
    await expect(row).toContainText('last used');

    page.once('dialog', (d) => d.accept());
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toHaveCount(0);
    const after = await fetch(srv.url + '/api/counts', { headers: { authorization: `Bearer ${token}` } });
    expect(after.status).toBe(401);
  } finally {
    await srv.close();
    lib.cleanup();
  }
});
