import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { homeBaseLibrary, idOf } from './home-base.ts';
import { blockInternet, startCabinet, type ServerHandle } from './helpers.ts';

// The text of a note: it looks the same while you write and while you read, and what you see is always in the file.

let lib: ReturnType<typeof homeBaseLibrary>;
let srv: ServerHandle;

test.beforeAll(async () => {
  lib = homeBaseLibrary();
  srv = await startCabinet(lib.dir);
});

test.afterAll(async () => {
  await srv?.stop();
  lib?.cleanup();
});

test.beforeEach(async ({ page }) => {
  await blockInternet(page);
  page.on('pageerror', (e) => {
    throw e;
  });
});

const pane = (page: Page) => page.locator('.nt-pane:not([hidden])');
const editor = (page: Page) => pane(page).getByTestId('notes-editor').locator('.cm-content');
const reading = (page: Page) => pane(page).getByTestId('note-reading').locator('> .prose-cabinet');
const menu = (page: Page) => page.locator('.cm-tooltip-autocomplete');
const columns = (page: Page) => editor(page).locator('.cm-l-cols');

/** A new note, open for writing with nothing selected in it. Returns what its file says. */
async function open(page: Page, title: string, body = '') {
  const r = await fetch(srv.url + '/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, body }) });
  const { item } = (await r.json()) as { item: { id: string; path: string } };
  await page.goto(srv.url + `/notes/${item.id}`);
  await expect(editor(page)).toBeVisible();
  return () => readFileSync(join(lib.dir, item.path), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

/** Put the cursor at the end of the note. */
async function toEnd(page: Page) {
  await editor(page).focus();
  await page.keyboard.press('ControlOrMeta+End');
}

/** Each word and where it is on the page. */
const words = (at: Locator) =>
  at.evaluate((root) => {
    const base = root.getBoundingClientRect();
    const out: Array<[word: string, x: number, y: number]> = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.parentElement!.closest('.katex, button, .cm-l-marker')) continue;
      for (const m of n.textContent!.matchAll(/[\p{L}\p{N}]+/gu)) {
        const r = document.createRange();
        r.setStart(n, m.index);
        r.setEnd(n, m.index + m[0].length);
        const q = r.getBoundingClientRect();
        if (q.width) out.push([m[0], q.left - base.left, q.top - base.top]);
      }
    }
    return out;
  });

/** Where the first letter of `text` is on the screen. */
const spot = (at: Locator, text: string) =>
  at.evaluate((root, t) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.textContent!.indexOf(t);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      const { left, top, height } = r.getBoundingClientRect();
      return { left, top, height };
    }
    return null;
  }, text);

async function clickBefore(page: Page, at: Locator, text: string) {
  const s = await spot(at, text);
  if (!s) throw new Error(`"${text}" is not there`);
  await page.mouse.click(s.left + 1, s.top + s.height / 2);
}

const EVERYTHING = `An opening line with **bold**, *italics*, ~~old~~, ==marked==, \`code\` and a [link](https://example.com).
A second line right under it.

## Lists

- one
- two with a long text that has to wrap around the edge of the page because it goes on and on and on, further than the line is wide, and then some
    - under two
- three

1. first
2. second

- [ ] to do due:2027-01-08
- [x] done, with [[mina-okafor]] in it

### Smaller heading
Text right under it.

> A quote that says something.
> On two lines.

\`\`\`ts
const x = 1;

const y = 2;
\`\`\`

---

| Name | What |
| --- | --- |
| lamp | [[paper-lantern]] |
| loaf | **bread** |

> [!green] A title with **bold**
> Text in it, with a [[bulb-colour-temperature]] link.
>
> - [ ] a task
>     - under
>
> After it.

> [!blue]
> No title here.

> [!warning]
> Named by its type.

> [!gold|half] Left
> - [ ] a
> - [x] b

> [!purple|half] Right
> Words.

The last line.`;

/** Every block right under the one before it, without blank lines. */
const TIGHT = `An opening line.
## Heading
Text right under it.
**A bold line:**
> A quote that says something.
> On two lines.
Text after the quote.
- one
- two
    - under two
After the list.
1. first
### Smaller heading
- [ ] to do due:2027-01-08
\`\`\`ts
const x = 1;
\`\`\`
Text after code.
---
Text after the line.
| Name | What |
| --- | --- |
| lamp | [[paper-lantern]] |

Text before an equation.
$$
x^2
$$
Text after it.
> [!green] A title
> Text in it.
> - [ ] a task
> - another
> After the list.
> **Bold in it**
> \`\`\`
> code in it
> \`\`\`
> > A quote in it.
Text after the block.
> [!blue]
> No title here.
Text before two of them.
> [!gold|half] Left
> - [ ] a

> [!purple|half] Right
> Words.
The last line.`;

for (const [name, width, text, fonts] of [
  ['', 1360, EVERYTHING, ''],
  [', in a narrow window', 820, EVERYTHING, ''],
  [' without blank lines', 1360, TIGHT, ''],
  [' in serif', 1360, TIGHT, 'serif'],
] as const) {
  test(`writing and reading put every word in the same place${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 2600 });
    await page.addInitScript((f) => f && localStorage.setItem('cabinet:fonts', f), fonts);
    await open(page, `Same place${name}`, text);
    await expect(columns(page)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const written = await words(editor(page));
    await page.keyboard.press('ControlOrMeta+e');
    await expect(reading(page)).toBeVisible();
    const read = await words(reading(page));
    expect(written.map(([w]) => w)).toEqual(read.map(([w]) => w));
    const moved = read.flatMap(([w, x, y], i) => (Math.abs(written[i]![1] - x) > 1 || Math.abs(written[i]![2] - y) > 1 ? [`${w}: ${Math.round(written[i]![1] - x)}, ${Math.round(written[i]![2] - y)}`] : []));
    expect(moved).toEqual([]);
  });
}

/** How high on the page each of these is. */
const tops = (page: Page, texts: string[]) => Promise.all(texts.map(async (t) => Math.round((await spot(editor(page), t))?.top ?? NaN)));

test('blocks have their space whether or not there is a blank line between them', async ({ page }) => {
  const at = async (title: string, by: string) => {
    await open(page, title, ['Opening', '# Mission', 'Words', '**Track:**', '> Motto', 'Students', '- health', 'Teams'].join(by));
    await page.evaluate(() => document.fonts.ready);
    return tops(page, ['Opening', 'Mission', 'Words', 'Track', 'Motto', 'Students', 'health', 'Teams']);
  };
  const tight = await at('Without', '\n');
  const loose = await at('With', '\n\n');
  const by = (y: number[]) => y.slice(1).map((v, i) => v - y[i]!);
  for (const [i, d] of by(tight).entries()) expect(Math.abs(d - by(loose)[i]!), `gap ${i}`).toBeLessThanOrEqual(1);
  // More over a heading and a bold line than under them, and a quote is apart from the text.
  const [mission, words, track, motto, students] = by(tight) as [number, number, number, number, number];
  expect(mission).toBeGreaterThan(words + 5);
  expect(track).toBeGreaterThan(motto + 10);
  expect(students).toBeGreaterThan(motto + 5);
});

test('Enter makes a paragraph, Shift-Enter a line break, and nothing moves when you type', async ({ page }) => {
  const body = await open(page, 'Paragraphs', 'First.\n\n# Heading\n\nLast.');
  await editor(page).getByText('First.').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const before = await tops(page, ['First.', 'Heading', 'Last.']);
  await page.keyboard.type('Second.');
  expect(await tops(page, ['First.', 'Heading', 'Last.'])).toEqual(before);
  await expect.poll(body).toBe('First.\n\nSecond.\n\n# Heading\n\nLast.');

  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Under it.');
  await expect.poll(body).toBe('First.\n\nSecond.\nUnder it.\n\n# Heading\n\nLast.');
  const [second, under] = (await tops(page, ['Second.', 'Under it.'])) as [number, number];
  const [first] = (await tops(page, ['First.'])) as [number];
  expect(second - first).toBeGreaterThan(under - second + 5);

  // Enter and Backspace undo each other.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('!');
  await expect.poll(body).toBe('First.\n\nSecond.\nUnder it.!\n\n# Heading\n\nLast.');

  // At the end of the note, under a heading and under code: the line is where the text will be.
  await toEnd(page);
  for (const text of ['## Next', '```\nlet a', '**Bold**']) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
    if (text.startsWith('```')) await page.keyboard.type('\n```');
    await page.keyboard.press('Enter');
    const caret = () =>
      page.evaluate(() => {
        const line = document.getSelection()!.anchorNode as Node;
        const el = (line instanceof Element ? line : line.parentElement!).closest('.cm-line')!;
        const r = el.getBoundingClientRect();
        return Math.round(r.bottom);
      });
    const empty = await caret();
    await page.keyboard.type('x');
    expect(Math.abs((await caret()) - empty), text).toBeLessThanOrEqual(1);
  }
});

test('the arrow keys and clicks go to text, not to the space between', async ({ page }) => {
  const text = 'One here.\n\nTwo here.\n\n\nThree here.\n\n- four';
  const body = await open(page, 'Arrows', text);
  await editor(page).focus();
  const type = async (want: string) => {
    await page.keyboard.type('X');
    await expect.poll(body).toBe(want);
    await page.keyboard.press('Backspace');
  };
  await page.keyboard.press('ControlOrMeta+Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await type(text.replace('Two here', 'Two Xhere'));
  await page.keyboard.press('ArrowDown');
  await type(text.replace('\n\n\n', '\n\nX\n\n').replace('X\n\n', 'X\n\n').replace('Two here.\n\nX\n\nThree', 'Two here.\nX\n\nThree'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowRight');
  await type(text.replace('four', 'Xfour'));
  await page.keyboard.press('ArrowLeft');
  await type(text.replace('Three here.', 'Three here.X'));
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await type(text.replace('One here.', 'One here.X'));

  // A click between two paragraphs.
  const [two, one] = (await tops(page, ['Two here.', 'One here.'])) as [number, number];
  const box = (await editor(page).boundingBox())!;
  const line = (await editor(page).locator('.cm-line').first().boundingBox())!;
  expect(two - one).toBeGreaterThan(line.height + 4);
  await page.mouse.click(box.x + 20, line.y + line.height + 4);
  await type(text.replace('One here.', 'One here.X'));
});

const COLUMNS = `Before.

> [!green|half] Build order
> - [x] Draw it
> - [ ] Glue the ribs due:2027-01-08
> - [ ] Hang it

> [!gold|half] The rule
> It has to come apart, says [[mina-okafor]] twice.

After.`;

test('blocks side by side open where you click, close again, and never change the text', async ({ page }) => {
  const body = await open(page, 'Side by side', COLUMNS);
  const blocks = columns(page).locator('.callout');
  await expect(blocks).toHaveCount(2);
  const [left, right] = [(await blocks.nth(0).boundingBox())!, (await blocks.nth(1).boundingBox())!];
  expect(Math.abs(left.y - right.y)).toBeLessThan(1);
  expect(right.x).toBeGreaterThan(left.x + left.width);

  // A click opens it with the cursor in front of the word that was clicked, also behind a link.
  const typed = async (before: string, text: string, want: string) => {
    await clickBefore(page, columns(page), before);
    await expect(columns(page)).toHaveCount(0);
    await page.keyboard.type(text);
    await expect.poll(body).toContain(want);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(body).toBe(COLUMNS);
    await page.keyboard.press('ControlOrMeta+Home');
    await expect(columns(page)).toBeVisible();
  };
  await typed('ribs', 'thin ', '- [ ] Glue the thin ribs due:2027-01-08');
  await typed('come', 'always ', 'It has to always come apart');
  await typed('twice', 'at least ', '[[mina-okafor]] at least twice.');
  await typed('rule', 'first ', '> [!gold|half] The first rule');

  // The arrow keys go through it line by line, and over the space before it.
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ArrowDown');
  await expect(columns(page)).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.type(' big');
  await expect.poll(body).toBe(COLUMNS.replace('Draw it', 'Draw it big'));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(body).toBe(COLUMNS);
});

test('the cursor goes where you click, and to both ends of the line, in lists in lists and in blocks', async ({ page }) => {
  const text = 'Start.\n\n- one\n    - [ ] under it all\n\n> [!green] Build\n> - [ ] in a block\n>     - deep in it\n\nLast line.';
  const body = await open(page, 'Clicks', text);
  for (const line of ['under it all', 'in a block', 'deep in it', 'Last line.']) {
    await clickBefore(page, editor(page), line.slice(line.indexOf(' ') + 1));
    for (const [key, want] of [['', line.replace(' ', ' X')], ['Home', `X${line}`], ['End', `${line}X`]] as const) {
      if (key) await page.keyboard.press(key);
      await page.keyboard.type('X');
      await expect.poll(body).toBe(text.replace(line, want));
      await page.keyboard.press('Backspace');
    }
  }
});

test('a checkbox in blocks side by side ticks without opening them', async ({ page }) => {
  const body = await open(page, 'Ticking', COLUMNS);
  const boxes = columns(page).locator('input[type=checkbox]');
  await expect(boxes).toHaveCount(3);
  await boxes.nth(1).click();
  await expect.poll(body).toBe(COLUMNS.replace('- [ ] Glue', '- [x] Glue'));
  await expect(boxes.nth(1)).toBeChecked();
  await expect(boxes.nth(2)).not.toBeChecked();
  await boxes.nth(0).focus();
  await page.keyboard.press('Space');
  await expect.poll(body).toContain('- [ ] Draw it');
  await expect(columns(page)).toBeVisible();
});

test('opening and closing blocks leaves the line you are on where it is', async ({ page }) => {
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long note.`).join('\n\n');
  await page.setViewportSize({ width: 1360, height: 800 });
  await open(page, 'Steady', `${filler}\n\n${COLUMNS}\n\n${filler.replace(/Line/g, 'Row')}`);
  await editor(page).focus();
  const y = async (text: string) => (await spot(editor(page), text))?.top ?? NaN;
  for (let i = 0; i < 30 && !((await y('After.')) < 600); i++) {
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(60);
  }

  const before = await y('come apart');
  await clickBefore(page, columns(page), 'come apart');
  await expect(columns(page)).toHaveCount(0);
  expect(Math.abs((await y('come apart')) - before)).toBeLessThan(3);

  const row = await y('Row 1 of');
  await clickBefore(page, editor(page), 'Row 1 of');
  await expect(columns(page)).toBeVisible();
  expect(Math.abs((await y('Row 1 of')) - row)).toBeLessThan(3);
});

test('blocks side by side stack when there is no room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'Stacked', COLUMNS);
  const stacked = async (at: Locator) => {
    const [a, b] = [(await at.nth(0).boundingBox())!, (await at.nth(1).boundingBox())!];
    expect(Math.abs(a.x - b.x)).toBeLessThan(1);
    expect(b.y).toBeGreaterThan(a.y + a.height);
  };
  await stacked(columns(page).locator('.callout'));
  await page.keyboard.press('ControlOrMeta+e');
  await stacked(reading(page).locator('.callout'));
});

test('a link to an item shows its name, and opens here, in a tab or beside', async ({ page }) => {
  await open(page, 'Links', 'Talk to [[mina-okafor]] about it, and [[paper-lantern|the lamp]].\n\nEnd.');
  const here = page.url();
  for (const mode of ['writing', 'reading']) {
    if (mode === 'reading') {
      // The page beside has the keyboard since it opened.
      await editor(page).getByText('End.').click();
      await page.keyboard.press('ControlOrMeta+e');
    }
    const at = mode === 'reading' ? reading(page) : editor(page);
    const person = at.locator('.ui-mention', { hasText: 'Mina Okafor' });
    await expect(person.locator('.ui-tile')).toBeVisible();
    await expect(at.locator('.ui-mention', { hasText: 'the lamp' })).toBeVisible();

    const tabs = page.getByTestId('tabs').getByRole('tab');
    await person.click({ modifiers: ['ControlOrMeta'] });
    await expect(page).toHaveURL(srv.url + `/notes/${idOf('mina-okafor')}`);
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();
    await expect(page).toHaveURL(here);

    await person.click({ modifiers: ['Shift'] });
    await expect(page.getByTestId('beside')).toContainText('Mina Okafor');
    await expect(page).toHaveURL(here);
  }
});

test('a plain click on a link goes there, and the cursor next to it shows its Markdown', async ({ page }) => {
  await open(page, 'One link', 'Talk to [[mina-okafor]] about it.');
  await toEnd(page);
  await page.keyboard.press('Home');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(editor(page)).toContainText('[[mina-okafor]]');
  await page.keyboard.press('End');
  await expect(editor(page)).not.toContainText('[[');
  await editor(page).locator('.ui-mention').click();
  await expect(page).toHaveURL(srv.url + `/notes/${idOf('mina-okafor')}`);
});

test('@ and [[ find items and days, and write a link', async ({ page }) => {
  const body = await open(page, 'Mentions');
  await toEnd(page);
  await page.keyboard.type('Ask @mina');
  await expect(menu(page)).toContainText('Mina Okafor');
  await expect(menu(page).locator('.ui-tile').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(body).toBe('Ask [[mina-okafor]]');

  await page.keyboard.type(' by @tomorrow');
  await expect(menu(page)).toContainText(/tomorrow/i);
  await page.keyboard.press('Enter');
  await expect.poll(body).toMatch(/^Ask \[\[mina-okafor\]\] by \[\[\d{4}-\d\d-\d\d\]\]$/);

  await page.keyboard.type(', see [[paper lan');
  await expect(menu(page)).toContainText('Paper lantern');
  await page.keyboard.press('Enter');
  await expect.poll(body).toMatch(/see \[\[paper-lantern\]\]$/);

  // Nothing fits: a note that isn't there yet.
  await page.keyboard.type(' and @Spare bulbs');
  await expect(menu(page)).toContainText('New note');
  await page.keyboard.press('Enter');
  await expect.poll(body).toMatch(/and \[\[Spare bulbs\]\]$/);

  // An address and code are left alone.
  await page.keyboard.type('\n\nwrite to me@mina');
  await page.waitForTimeout(400);
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type(' or `@mina');
  await page.waitForTimeout(400);
  await expect(menu(page)).toHaveCount(0);
});

test('the / menu makes coloured blocks, columns and tasks', async ({ page }) => {
  const body = await open(page, 'Blocks');
  await toEnd(page);
  await page.keyboard.type('/colour');
  await expect(menu(page)).toContainText('Coloured block');
  await page.keyboard.press('Enter');
  await expect(menu(page)).toContainText('Purple');
  await menu(page).getByText('Purple').click();
  await page.keyboard.type('A thought\nWith a line in it.');
  await expect.poll(body).toBe('> [!purple] A thought\n> With a line in it.');
  await expect(editor(page).locator('.cm-l-callout.c-purple').first()).toBeVisible();

  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/task');
  await expect(menu(page)).toContainText('Task');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Buy paper due:2027-01-08\n');
  await expect.poll(body).toContain('\n- [ ] Buy paper due:2027-01-08');
  await expect(editor(page).locator('.md-due')).toHaveText(/8/);
  await expect(editor(page)).not.toContainText('due:');

  await page.keyboard.press('Enter');
  await page.keyboard.type('/two');
  await expect(menu(page)).toContainText('Two columns');
  await page.keyboard.press('Enter');
  await page.keyboard.type('First');
  await expect.poll(body).toContain('> [!green|half] First\n> \n\n> [!gold|half] Right\n>');
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(columns(page).locator('.callout')).toHaveCount(2);
});

test('a note shown in another one has the same blocks and links', async ({ page }) => {
  await open(page, 'Shows another', 'Before.\n\n![[paper-lantern]]\n\nAfter.');
  await page.keyboard.press('ControlOrMeta+e');
  const shown = reading(page).locator('.embed-note');
  await expect(shown.locator('.callout')).toHaveCount(4);
  await expect(shown.locator('.md-due')).toBeVisible();
  await shown.locator('.ui-mention', { hasText: 'Mina Okafor' }).first().click();
  await expect(page).toHaveURL(srv.url + `/notes/${idOf('mina-okafor')}`);
});
