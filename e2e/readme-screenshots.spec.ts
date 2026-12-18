// README screenshots: docs/readme/<name>-<theme>.png, light and dark, from the synthetic sample
// library. Each screen is captured at 2x and framed as a window on a soft backdrop.
//
//   pnpm exec playwright test e2e/readme-screenshots.spec.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { ROOT, blockInternet, pasteText, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

const OUT = join(ROOT, 'docs/readme');
const VIEW = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

const ARTICLE = '01KT4WEJR0Y2N14XGJZR7NJ59V'; // Japanese listening rooms
const PROJECT = '01KT6BC1M0VB59D41FTYXXAFSH'; // Reading corner

let library: ReturnType<typeof tempLibrary>;
let server: ServerHandle;
let framer: Browser;

test.use({ viewport: VIEW, deviceScaleFactor: 2 });
test.describe.configure({ timeout: 120_000 });

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  library = tempLibrary();
  server = await startCabinet(library.dir);
  framer = await chromium.launch();
});

test.afterAll(async () => {
  await framer?.close();
  await server?.stop();
  library?.cleanup();
});

for (const theme of THEMES) {
  test(`README screenshots (${theme})`, async ({ page }) => {
    await blockInternet(page);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((t) => {
      localStorage.setItem('cabinet:theme', t);
      localStorage.setItem('cabinet.canvas.camera.main', JSON.stringify({ x: 40, y: 70, scale: 0.9 }));
      localStorage.setItem('cabinet.canvas.camera.#index', JSON.stringify(['main']));
    }, theme);
    const save = (name: string) => capture(page, name, theme);

    await page.goto(server.url + '/');
    await expect(page.getByTestId('paste-strip')).toBeVisible();

    await pasteText(page, 'Lamps belong below eye level. Light the wall, not the room.');
    const sheet = page.getByTestId('capture-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('textbox', { name: 'Who said it (optional)' }).fill('A lighting designer, overheard');
    await sheet.getByRole('textbox', { name: 'Why I saved this' }).click();
    await page.keyboard.type('The rule to follow for the [[read');
    await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('Reading corner');
    await page.keyboard.press('Enter');
    await sheet.getByRole('button', { name: 'What makes a room calm link' }).click();
    await settle(page);
    await save('capture');
    await page.keyboard.press('Escape');

    await page.goto(`${server.url}/canvases/main`);
    await expect(page.getByTestId('canvas')).toBeVisible();
    await expect(page.locator('[data-node-id="n-lamp"] .cv-cover img')).toHaveJSProperty('complete', true);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await settle(page);
    await capture(page, 'canvas', theme, { keepStatus: true });

    await page.goto(`${server.url}/item/${ARTICLE}`);
    await expect(page.getByRole('heading', { name: 'Saved content' })).toBeVisible();
    await settle(page);
    await save('reader');

    await page.goto(`${server.url}/item/${PROJECT}`);
    await expect(page.getByRole('main').getByText('A calm corner by the window').first()).toBeVisible();
    await settle(page);
    await save('project');

    await page.goto(server.url + '/search');
    await page.getByTestId('search-input').fill('warm light');
    await expect(page.getByTestId('match-field').first()).toBeVisible();
    await settle(page);
    await save('search');
  });
}

/** Wait for images and fonts, move the pointer out of the way, hide toasts. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => (img.complete ? null : img.decode().catch(() => null))));
  });
  await page.mouse.move(VIEW.width - 4, VIEW.height - 4);
  await page.waitForTimeout(300);
}

async function capture(page: Page, name: string, theme: Theme, opts: { keepStatus?: boolean } = {}) {
  const raw = await page.screenshot({ style: opts.keepStatus ? '' : '[role="status"] { visibility: hidden !important; }' });
  writeFileSync(test.info().outputPath(`${name}-${theme}-raw.png`), raw);
  writeFileSync(join(OUT, `${name}-${theme}.png`), await frame(raw, theme));
}

/** The capture as a window with a title bar and a soft shadow, on a gradient backdrop. */
async function frame(raw: Buffer, theme: Theme): Promise<Buffer> {
  const dark = theme === 'dark';
  const pad = 72;
  const bar = 38;
  const ctx = await framer.newContext({ viewport: { width: VIEW.width + pad * 2, height: VIEW.height + bar + pad * 2 }, deviceScaleFactor: 1.25 });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><body><div class="stage"><div class="window">
    <div class="bar"><i></i><i></i><i></i><span>Cabinet</span></div>
    <img src="data:image/png;base64,${raw.toString('base64')}">
  </div></div></body></html>
  <style>
    html, body { margin: 0; }
    .stage {
      padding: ${pad}px; display: flex; justify-content: center;
      background:
        radial-gradient(1200px 700px at 0% 0%, ${dark ? 'rgba(196,140,82,.22)' : 'rgba(232,186,132,.55)'}, transparent 60%),
        radial-gradient(1100px 700px at 100% 100%, ${dark ? 'rgba(92,112,150,.22)' : 'rgba(170,190,214,.55)'}, transparent 60%),
        ${dark ? '#121110' : '#f3ede4'};
    }
    .window {
      width: ${VIEW.width}px; border-radius: 14px; overflow: hidden;
      background: ${dark ? '#1c1b19' : '#fbf9f5'};
      box-shadow:
        0 0 0 1px ${dark ? 'rgba(255,255,255,.09)' : 'rgba(40,30,20,.10)'},
        0 2px 6px rgba(0,0,0,${dark ? '.4' : '.06'}),
        0 30px 80px -20px rgba(${dark ? '0,0,0,.75' : '60,40,20,.30'});
    }
    .bar {
      height: ${bar}px; display: flex; align-items: center; gap: 8px; padding: 0 16px; position: relative;
      background: ${dark ? '#242220' : '#efebe4'};
      border-bottom: 1px solid ${dark ? 'rgba(255,255,255,.06)' : 'rgba(40,30,20,.08)'};
    }
    .bar i { width: 12px; height: 12px; border-radius: 50%; display: block; }
    .bar i:nth-child(1) { background: #ff5f57; } .bar i:nth-child(2) { background: #febc2e; } .bar i:nth-child(3) { background: #28c840; }
    .bar span {
      position: absolute; left: 0; right: 0; text-align: center; pointer-events: none;
      font: 500 13px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif;
      color: ${dark ? 'rgba(255,255,255,.55)' : 'rgba(40,30,20,.55)'};
    }
    .window img { display: block; width: ${VIEW.width}px; height: ${VIEW.height}px; }
  </style>`);
  await page.locator('.window img').evaluate((img: HTMLImageElement) => img.decode());
  const png = await page.locator('.stage').screenshot();
  await ctx.close();
  return png;
}
