import { expect, test } from '@playwright/test';
import { blockInternet, startCabinet, tempLibrary, type ServerHandle } from './helpers.ts';

let library: ReturnType<typeof tempLibrary>;
let server: ServerHandle;

test.beforeAll(async () => {
  library = tempLibrary();
  server = await startCabinet(library.dir);
});

test.afterAll(async () => {
  await server?.stop();
  library?.cleanup();
});

test('library views preserve filters, remember density, and fit a phone', async ({ page, request }) => {
  await blockInternet(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${server.url}/library?type=image&view=cards`);
  const masonry = page.locator('.library-masonry');
  await expect(masonry.locator('[data-type="image"]').first()).toBeVisible();
  await expect(masonry).toHaveCSS('column-count', '2');
  await expect(masonry.locator('img').first()).toHaveAttribute('loading', 'lazy');
  const slider = page.getByRole('slider', { name: 'Tile size' });
  await slider.focus();
  await slider.press('End');
  await expect(slider).toHaveValue('5');
  await page.reload();
  await expect(slider).toHaveValue('5');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

  const views = page.getByRole('group', { name: 'Library view' });
  await views.getByRole('button', { name: 'Graph' }).click();
  await expect(page).toHaveURL(/view=graph/);
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  const graph = await (await request.get(`${server.url}/api/library/graph?type=image&status=inbox,library`)).json();
  expect(graph.nodes.length).toBeGreaterThan(0);
  expect(graph.nodes.every((node: { type: string }) => node.type === 'image')).toBe(true);
  const ids = new Set(graph.nodes.map((node: { id: string }) => node.id));
  expect(graph.edges.every((edge: { source: string; target: string }) => ids.has(edge.source) && ids.has(edge.target))).toBe(true);
  await page.goto(`${server.url}/library?type=image`);
  await expect(views.getByRole('button', { name: 'Graph' })).toHaveAttribute('aria-pressed', 'true');
  await views.getByRole('button', { name: 'List' }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page).toHaveURL(/type=image/);
});

test('appearance follows the system, persists overrides, and uses readable token pairs', async ({ page }) => {
  await blockInternet(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${server.url}/settings`);
  const html = page.locator('html');
  const theme = page.getByRole('combobox', { name: 'Theme' });
  await expect(theme).toHaveValue('system');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  for (const appearance of ['light', 'dark', 'catalogue']) {
    await theme.selectOption(appearance);
    await expect(html).toHaveAttribute('data-theme', appearance);
    const { window, ratios } = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      const color = (name: string) => css.getPropertyValue(`--color-${name}`).trim();
      const brightness = (name: string) => {
        const value = color(name).slice(1);
        const hex = value.length === 3 ? [...value].map((digit) => digit.repeat(2)).join('') : value;
        return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
          const channel = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255;
          return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
        }, 0);
      };
      const pairs = [
        ['ink', 'paper'], ['ink-soft', 'card'], ['faded', 'paper'], ['faded', 'paper-deep'], ['faded', 'sidebar'],
        ['lamp', 'paper'], ['lamp', 'lamp-wash'], ['brass', 'sidebar'], ['alert', 'alert-wash'], ['on-alert', 'alert'],
        ['on-lamp', 'lamp'], ['on-ink', 'ink'], ['on-highlight', 'highlight'],
      ];
      return { window: color('sidebar'), ratios: pairs.map(([a, b]) => {
        const light = brightness(a);
        const dark = brightness(b);
        return { pair: `${a}/${b}`, ratio: (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05) };
      }) };
    });
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', window);
    for (const { pair, ratio } of ratios) expect(ratio, `${appearance} ${pair}`).toBeGreaterThanOrEqual(4.5);
  }
  await page.reload();
  await expect(theme).toHaveValue('catalogue');
  await page.goto(`${server.url}/library`);
  await expect(page.locator('.library-tile').first()).toHaveCSS('background-image', /repeating-linear-gradient/);
});

test('the font is serif titles, all serif or all sans, in every window, and menus stay sans', async ({ page, request }) => {
  await blockInternet(page);
  const { item } = (await (await request.post(`${server.url}/api/notes`, { data: { title: 'Fonts', body: '# Heading\n\nWords.' } })).json()) as { item: { id: string } };
  const note = await page.context().newPage();
  await blockInternet(note);
  await note.goto(`${server.url}/notes/${item.id}`);
  const title = note.locator('.cm-l-heading');
  const text = note.locator('.cm-line', { hasText: 'Words.' });
  await expect(text).toBeVisible();

  await page.goto(`${server.url}/settings`);
  const font = page.getByRole('combobox', { name: 'Font' });
  await expect(font).toHaveValue('mixed');
  const [serif, sans] = [/^"?Newsreader/, /^"?Libre Franklin/];
  for (const [value, heading, words] of [['mixed', serif, sans], ['serif', serif, serif], ['sans', sans, sans]] as const) {
    await font.selectOption(value);
    await expect(title).toHaveCSS('font-family', heading);
    await expect(text).toHaveCSS('font-family', words);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', heading);
    await expect(font).toHaveCSS('font-family', sans);
    await expect(note.getByTestId('tabs').getByRole('tab').first()).toHaveCSS('font-family', sans);
  }
  await page.reload();
  await expect(font).toHaveValue('sans');
  await expect(page.locator('html')).toHaveAttribute('data-fonts', 'sans');
});
