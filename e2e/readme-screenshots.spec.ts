// The pictures in the README (docs/readme/<name>-<theme>.png, light and dark, each framed as a window) and the
// pages of the screen tour that no other test takes (docs/screenshots). All from a made-up library.
//
//   pnpm exec playwright test e2e/readme-screenshots.spec.ts
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { ROOT, blockInternet, shot, startCabinet, type ServerHandle } from './helpers.ts';
import { homeBaseLibrary, idOf } from './home-base.ts';

const OUT = join(ROOT, 'docs/readme');
const VIEW = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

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

const LECTURE = `How long a sound stays in a room after it stops. Builds on [[lecture-2-bass-and-corners]].

$$
T_{60} = 0.161 \\, \\frac{V}{A}
$$

- A **big** room with hard walls rings for seconds
- A **small** one full of books is done in a third of one
- For talking, aim for ==under half a second==

> [!gold|half] For the reading corner
> 28 cubic metres, so about 9 square metres of something soft. The rug is four of them.

> [!purple|half] Ask next week
> Does a paper lantern count for anything, or is it too light?

- [x] Measure the room
- [ ] Clap test with the rug and without it
- [ ] Read the chapter in [[room-acoustics-primer]]
`;

/** What an agent noticed, for "Found overnight". */
const FINDS = [
  { type: 'link', text: 'The glue tests answer a question the paper lantern still has open.', items: ['glue-tests', 'paper-lantern'] },
  { type: 'link', text: 'What makes a room calm and How rooms sound keep coming back to the same rule.', items: ['what-makes-a-room-calm', 'how-rooms-sound'] },
];

let library: ReturnType<typeof homeBaseLibrary>;
let server: ServerHandle;
let framer: Browser;
let lecture: string;

test.use({ viewport: VIEW, deviceScaleFactor: 2 });
test.describe.configure({ mode: 'serial', timeout: 180_000 });

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  library = homeBaseLibrary();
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

/** Open a page and wait for what it is about, and for its pictures. */
async function open(page: Page, path: string, ready: (page: Page) => Promise<unknown>) {
  await page.goto(server.url + path);
  await ready(page);
  await settle(page);
}

const PAGES = {
  home: (page: Page) => open(page, '/', (p) => expect(p.getByTestId('home').getByText('The glue tests answer')).toBeVisible()),
  arrange: async (page: Page) => {
    await PAGES.home(page);
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    await expect(page.getByTestId('home-tray')).toBeVisible();
    await settle(page);
  },
  project: (page: Page) => open(page, `/notes/${idOf('paper-lantern')}`, (p) => expect(p.getByTestId('fields').first()).toBeVisible()),
  board: (page: Page) => open(page, '/k/idea', (p) => expect(p.getByTestId('kind-page').getByText('A lamp that dims as you read')).toBeVisible()),
  day: (page: Page) => open(page, '/today', (p) => expect(p.getByTestId('day-note').getByText('The ribs are sanded')).toBeVisible()),
  tasks: (page: Page) => open(page, '/tasks', (p) => expect(p.getByText('Glue the last three ribs').first()).toBeVisible()),
  search: async (page: Page) => {
    await PAGES.home(page);
    await page.getByTestId('sidebar-search').click();
    await page.getByTestId('palette').getByRole('combobox').fill('light #lighting ');
    await expect(page.getByTestId('find-preview')).toBeVisible();
    await settle(page);
  },
  beside: async (page: Page) => {
    await open(page, `/notes/${idOf('idea-listening-hour')}`, (p) => expect(p.getByTestId('notes-editor')).toBeVisible());
    await page.getByTestId('notes-editor').locator('.cm-wikilink').first().click({ modifiers: ['Shift'] });
    await expect(page.getByTestId('beside').getByTestId('reader')).toBeVisible();
    await settle(page);
  },
  canvas: async (page: Page) => {
    await open(page, '/canvases/main', (p) => expect(p.getByText('Saved', { exact: true })).toBeVisible());
    await expect(page.locator('[data-node-id="n-lamp"] .cv-cover img')).toHaveJSProperty('complete', true);
  },
  notes: (page: Page) => open(page, `/notes/${lecture}`, (p) => expect(p.locator('.cm-content .katex-display')).toBeVisible()),
  profile: (page: Page) => open(page, '/profile', (p) => expect(p.getByText('Put measurements in centimetres first.')).toBeVisible()),
};

for (const theme of THEMES) {
  test(`README screenshots (${theme})`, async ({ page }) => {
    await start(page, theme);
    for (const name of ['home', 'arrange', 'project', 'board', 'day', 'search', 'beside', 'canvas', 'notes', 'profile'] as const) {
      await PAGES[name](page);
      await capture(page, name, theme, { keepStatus: name === 'canvas' });
    }
  });
}

test.describe('the screen tour', () => {
  test.use({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1 });
  test('README screenshots: what the other tests leave out', async ({ page }) => {
    await start(page, 'light');
    const tour = { home: '00-home', day: '20-day', tasks: '21-tasks', project: '22-project', board: '23-board', search: '24-search', profile: '17-profile' } as const;
    for (const [name, file] of Object.entries(tour)) {
      await PAGES[name as keyof typeof tour](page);
      await shot(page, `${file}.png`);
    }
    await page.goto(server.url + '/settings/capture');
    await expect(page.getByText('Device tokens')).toBeVisible();
    await settle(page);
    await shot(page, '18-capture-settings.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await PAGES.home(page);
    await shot(page, '19-home-phone.png');
  });
});

async function start(page: Page, theme: Theme) {
  await blockInternet(page);
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.addInitScript((t) => localStorage.setItem('cabinet:theme', t), theme);
}

/** A lecture, a profile with an edit an agent suggests, and what an agent found. */
async function seed(token: string) {
  const note = await send('POST', '/api/notes', { title: 'Lecture 3: How long a room rings', kind: 'class', fields: { stage: 'In progress', course: ['[[how-rooms-sound]]'] }, tags: ['acoustics'], body: LECTURE });
  lecture = note.item.id;
  const current = await (await fetch(server.url + '/api/profile')).json();
  await send('PUT', '/api/profile', { text: PROFILE, baseHash: current.hash || undefined });
  await mcp(token, 'suggest_profile_edit', {
    section: 'How I like documents and writing',
    change: 'Put measurements in centimetres first.',
    reason: 'Corrected it twice while planning the reading corner.',
    thread_title: 'Reading corner lamp',
  });
  for (const find of FINDS) await mcp(token, 'leave_find', find);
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
    // Pictures that are hidden or further down only load when they come into view, so this stops waiting at some point.
    const loaded = Promise.all([...document.images].map((img) => (img.complete ? null : img.decode().catch(() => null))));
    await Promise.race([loaded, new Promise((done) => setTimeout(done, 3000))]);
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
