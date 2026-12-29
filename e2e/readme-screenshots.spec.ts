// README screenshots: docs/readme/<name>-<theme>.png, light and dark, from the synthetic sample
// library. Each screen is captured at 2x and framed as a window on a soft backdrop.
//
//   pnpm exec playwright test e2e/readme-screenshots.spec.ts
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { ROOT, blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

const OUT = join(ROOT, 'docs/readme');
const VIEW = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

const ARTICLE = '01KT4WEJR0Y2N14XGJZR7NJ59V'; // Japanese listening rooms

const PROFILE = `# How Sam works

## Who I am
Designer and weekend woodworker. I collect ideas about rooms, light and sound, and slowly turn them into things.

## How I think and build
Show me one good option first, then the alternatives. Sketch before building.

## How I like documents and writing
Plain words, short paragraphs, real numbers. Tables when comparing.

## How I want AI to work with me
Look things up in my library before guessing. Ask before buying anything.
`;

const LECTURE = `How much the quantity people buy moves when the price does. Builds on [[supply-and-demand]].

## Formula
$$
\\varepsilon_d = \\frac{\\%\\,\\Delta Q_d}{\\%\\,\\Delta P}
$$

- Above 1 is **elastic**: a small rise in price loses a lot of buyers
- Below 1 is **inelastic**: ==people keep buying anyway==

> [!tip] For the exam
> Draw both curves and shade the change in revenue.

## Reading
- [x] Chapter 5
- [ ] Problem set 3, due Friday
- [ ] Compare with [[consumer-surplus]]
`;

let library: ReturnType<typeof tempLibrary>;
let server: ServerHandle;
let framer: Browser;
let lecture: string;

test.use({ viewport: VIEW, deviceScaleFactor: 2 });
test.describe.configure({ mode: 'serial', timeout: 120_000 });

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  library = tempLibrary();
  const out = spawnSync(process.execPath, [join(ROOT, 'apps/cli/src/main.ts'), 'token', 'claude', '--library', library.dir], { encoding: 'utf8' });
  const token = /cab_[A-Za-z0-9_-]+/.exec(out.stdout)![0];
  server = await startCabinet(library.dir);
  framer = await chromium.launch();
  await seed(token);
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
      localStorage.setItem('cabinet.notes.open', JSON.stringify(['Econ 101', 'Econ 101/Week 3']));
      localStorage.setItem('cabinet.notes.side', '1');
      localStorage.setItem('cabinet.canvas.camera.main', JSON.stringify({ x: 40, y: 70, scale: 0.9 }));
      localStorage.setItem('cabinet.canvas.camera.#index', JSON.stringify(['main']));
    }, theme);
    const save = (name: string) => capture(page, name, theme);

    await page.goto(server.url + '/');
    await expect(page.getByTestId('today-card').filter({ hasText: 'Inside a Tokyo listening bar' })).toBeVisible();
    await settle(page);
    await save('today');

    await page.goto(server.url + '/library');
    await page.getByTestId('search-input').fill('warm light');
    await expect(page.getByTestId('match-field').first()).toBeVisible();
    await settle(page);
    await save('search');

    await page.goto(`${server.url}/item/${ARTICLE}`);
    await expect(page.getByTestId('reader')).toBeVisible();
    await settle(page);
    await save('reader');

    await page.goto(`${server.url}/canvases/main`);
    await expect(page.getByTestId('canvas')).toBeVisible();
    await expect(page.locator('[data-node-id="n-lamp"] .cv-cover img')).toHaveJSProperty('complete', true);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await settle(page);
    await capture(page, 'canvas', theme, { keepStatus: true });

    await page.goto(`${server.url}/notes/${lecture}`);
    await expect(page.locator('.cm-content .katex-display')).toBeVisible();
    await expect(page.locator('.cm-l-callout-title')).toHaveText('For the exam');
    await expect(page.getByTestId('backlinks')).toContainText('Exam plan');
    await settle(page);
    await save('notes');

    await page.goto(server.url + '/profile');
    await expect(page.getByTestId('profile-title')).toHaveText('How Sam works');
    await expect(page.getByText('Put measurements in centimetres first.')).toBeVisible();
    await settle(page);
    await save('profile');
  });
}

/** Two fresh captures for Today, a profile, and an agent's suggested edit to it. */
async function seed(token: string) {
  await send('POST', '/api/items', {
    type: 'text',
    title: 'Light the wall, not the room',
    status: 'inbox',
    tags: ['lighting', 'idea'],
    captured_via: 'telegram',
    frontmatter: { summary: 'Lamps below eye level, aimed at a pale wall, make a small room feel calm without feeling dark.' },
    body: 'Lamps below eye level, aimed at a pale wall.\n\n## Related\n- [[what-makes-a-room-calm]]: the same rule, from your own notes\n- [[paper-lamp-photo]]: the glow you saved in June\n',
  });
  await send('POST', '/api/items', {
    type: 'video',
    title: 'Inside a Tokyo listening bar',
    status: 'inbox',
    tags: ['audio', 'interiors'],
    captured_via: 'ios',
    frontmatter: {
      source: { url: 'https://www.youtube.com/watch?v=example', site: 'youtube.com' },
      summary: 'A ten-minute tour of a twelve-seat bar built around one record player, low lamps and a cedar counter.',
    },
    body: 'A tour of a small listening bar.\n\n## Related\n- [[japanese-listening-rooms]]: you saved the article in June\n- [[listening-bar-counter]]: the same counter\n',
  });
  await send('POST', '/api/notes', { title: 'Supply and demand', folder: 'Econ 101/Week 2', body: 'Where the two curves meet.' });
  await send('POST', '/api/notes', { title: 'Consumer surplus', folder: 'Econ 101/Week 3', body: 'What buyers would have paid, minus what they did pay.' });
  const note = await send('POST', '/api/notes', { title: 'Price elasticity', folder: 'Econ 101/Week 3', tags: ['econ'], body: LECTURE });
  lecture = note.item.id;
  await send('POST', '/api/notes', { title: 'Exam plan', folder: 'Econ 101', body: 'Start with [[price-elasticity]], then everything in [[Econ 101/Week 2/]].' });
  const current = await (await fetch(server.url + '/api/profile')).json();
  await send('PUT', '/api/profile', { text: PROFILE, baseHash: current.hash || undefined });
  await mcp(token, 'suggest_profile_edit', {
    section: 'How I like documents and writing',
    change: 'Put measurements in centimetres first.',
    reason: 'Corrected it twice while planning the reading corner.',
    thread_title: 'Reading corner lamp',
  });
}

async function send(method: string, path: string, json: unknown) {
  const r = await fetch(server.url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** One MCP tool call over Streamable HTTP, as an agent would make it. */
async function mcp(token: string, name: string, args: Record<string, unknown>) {
  const r = await fetch(server.url + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await r.json();
  if (body.result?.isError) throw new Error(body.result.content[0].text);
}

/** Wait for images and fonts, move the pointer out of the way. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => (img.complete ? null : img.decode().catch(() => null))));
  });
  await page.mouse.move(VIEW.width - 4, VIEW.height - 4);
  await page.waitForTimeout(300);
}

async function capture(page: Page, name: string, theme: Theme, opts: { keepStatus?: boolean } = {}) {
  const style = '::-webkit-search-cancel-button { display: none !important; }' + (opts.keepStatus ? '' : ' [role="status"] { visibility: hidden !important; }');
  const raw = await page.screenshot({ style });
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
