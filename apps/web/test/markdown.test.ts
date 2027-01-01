import { describe, expect, test, vi } from 'vitest';
import { addDays } from '@cabinet/core/days';
import { COLORS, type Kind } from '@cabinet/core/kinds';
import type { ItemSummary } from '../src/lib/api.ts';
import { today } from '../src/lib/base.ts';
import { blankLines, dayLabel, linkTo, parseCallout, renderMarkdown, type RenderOptions, type Resolver } from '../src/lib/markdown.ts';
import { dueLabel } from '../src/tasks/TaskRow.tsx';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const ITEMS: Record<string, Partial<ItemSummary>> = {
  lamp: { id: 'i1', slug: 'lamp', title: 'A paper lamp', type: 'note', kind: 'project' },
  page: { id: 'i2', slug: 'page', title: 'A saved page', type: 'article' },
  '2026-03-04': { id: 'i3', slug: '2026-03-04', title: 'March 4, 2026', type: 'note', kind: 'day' },
};
const resolve: Resolver = (t) => (ITEMS[t] ? { id: ITEMS[t].id!, title: ITEMS[t].title!, item: ITEMS[t] as ItemSummary } : null);
const raw = (md: string, opts: RenderOptions = {}) => renderMarkdown(md, resolve, { note: true, ...opts });
/** Without line breaks and icons. */
const html = (md: string, opts: RenderOptions = {}) => raw(md, opts).replace(/\n|<svg.*?<\/svg>/g, '');
const gaps = (md: string) => [...raw(md).matchAll(/data-by="(\w+)"/g)].map((m) => m[1]);

describe('coloured blocks', () => {
  test('every colour by its name', () => {
    for (const color of COLORS) expect(parseCallout(`[!${color}] Title`)).toEqual({ color, width: undefined, written: 'Title', title: 'Title', mark: color.length + 4 });
    expect(parseCallout('[!Yellow]')).toMatchObject({ color: 'gold', title: '' });
    expect(parseCallout('[!grey]')).toMatchObject({ color: 'gray', title: '' });
  });

  test('the names there were keep working, and are the title when there is none', () => {
    const colors = { note: 'blue', info: 'blue', anything: 'blue', tip: 'green', warning: 'orange', danger: 'red', important: 'pink', question: 'purple', example: 'teal', quote: 'gray' };
    for (const [type, color] of Object.entries(colors)) expect(parseCallout(`[!${type}]`)).toMatchObject({ color, written: '', title: type[0].toUpperCase() + type.slice(1) });
    expect(parseCallout('[!note]- Folded')).toMatchObject({ color: 'blue', title: 'Folded', mark: 9 });
  });

  test('the width, and what is no block', () => {
    expect(parseCallout('[!green|half] A')).toMatchObject({ color: 'green', width: 'half', title: 'A', mark: 14 });
    expect(parseCallout('[!blue| Third ]')).toMatchObject({ width: 'third' });
    expect(parseCallout('[!blue|wide] A')).toMatchObject({ width: undefined, title: 'A' });
    for (const s of ['[green] A', '![!green] A', 'a [!green]', '[!] A', '[! green]']) expect(parseCallout(s)).toBeNull();
  });

  test('drawn with its colour; a colour is not a title', () => {
    expect(html('> [!green] The **rule**\n> Text.')).toBe('<div class="callout c-green"><p class="callout-title">The <strong>rule</strong></p><p>Text.</p></div>');
    expect(html('> [!gold]\n> Text.')).toBe('<div class="callout c-gold"><p>Text.</p></div>');
    expect(html('> [!tip]\n> Text.')).toContain('<p class="callout-title">Tip</p>');
    expect(html('> Just a quote.')).toBe('<blockquote><p>Just a quote.</p></blockquote>');
  });

  test('only in notes', () => {
    expect(renderMarkdown('> [!green] A', resolve)).toContain('<blockquote>');
  });
});

describe('side by side', () => {
  const block = (width: string, title: string) => `> [!green|${width}] ${title}\n> text`;
  /** Only the boxes and the titles. */
  const shape = (md: string) => html(md).replace(/<p>text<\/p>| class="callout c-green"|<p class="callout-title">|<\/p>/g, '');

  test('halves that follow each other are in two columns, and keep their order', () => {
    const md = ['A', 'B', 'C'].map((t) => block('half', t)).join('\n\n');
    expect(shape(md)).toBe('<div class="md-cols" data-cols="2"><div><div><div style="order:0">A</div><div style="order:2">C</div></div><div><div style="order:1">B</div></div></div></div>');
  });

  test('thirds are in three, two of them in two', () => {
    expect(html(['A', 'B', 'C', 'D'].map((t) => block('third', t)).join('\n\n'))).toContain('data-cols="3"');
    expect(html(['A', 'B'].map((t) => block('third', t)).join('\n\n'))).toContain('data-cols="2"');
  });

  test('one on its own, or next to something else, is an ordinary block', () => {
    expect(html(block('half', 'A'))).not.toContain('md-cols');
    expect(html(`${block('half', 'A')}\n\nwords\n\n${block('half', 'B')}`)).not.toContain('md-cols');
    expect(html(`${block('half', 'A')}\n\n${block('third', 'B')}`)).not.toContain('md-cols');
    expect(html(`${block('half', 'A')}\n\n${block('half', 'B')}\n\nwords`)).toMatch(/^<div class="md-cols".*<\/div><div class="md-gap" data-by="callout"><\/div><p>words<\/p>$/);
  });
});

describe('blank lines', () => {
  test('one is the space between two blocks, more add whole lines', () => {
    expect(blankLines(1, 'text', 'text')).toEqual(['text']);
    expect(blankLines(1, 'text', 'list')).toEqual(['list']);
    expect(blankLines(1, 'heading', 'text')).toEqual(['heading']);
    expect(blankLines(1, 'heading', 'callout')).toEqual(['callout']);
    expect(blankLines(0, 'text', 'text')).toEqual([]);
    expect(blankLines(3, 'text', 'callout')).toEqual(['text', 'full', 'callout']);
    expect(blankLines(2, null, 'text')).toEqual(['full', 'full']);
  });

  test('the one you are about to type on is a whole one', () => {
    // Enter at the end of the text, and again.
    expect(blankLines(1, 'text', null)).toEqual(['full']);
    expect(blankLines(2, 'text', null)).toEqual(['text', 'full']);
    // Enter between two paragraphs.
    expect(blankLines(2, 'text', 'text')[0]).toBe('full');
  });

  test('are in what is read', () => {
    expect(gaps('a\n\nb')).toEqual(['text']);
    expect(gaps('a\nb')).toEqual([]);
    expect(gaps('a\n\n\n\nb')).toEqual(['text', 'full', 'text']);
    expect(gaps('# a\n\nb\n\n- c\n\n- d\n\ne')).toEqual(['heading', 'list', 'list', 'text']);
    expect(gaps('> a\n>\n> b')).toEqual(['text']);
    expect(gaps('> [!green] a\n>\n> b\n\nc')).toEqual(['heading', 'callout']);
    expect(renderMarkdown('a\n\nb', resolve)).not.toContain('md-gap');
  });
});

describe('links', () => {
  const KINDS = [{ id: 'project', name: 'Project', plural: 'Projects', icon: 'box', color: 'teal', fields: [] }] as Kind[];

  test('have the tile of their kind and an underlined name', () => {
    expect(html('[[lamp]]')).toBe('<p><a class="wikilink ui-mention" data-id="i1" data-type="note" href="/notes/i1"><span class="ui-tile c-green" aria-hidden="true"></span><u>A paper lamp</u></a></p>');
    expect(html('[[lamp]]', { kinds: KINDS })).toContain('c-teal');
    expect(html('[[page|this one]]')).toMatch(/data-id="i2" data-type="article" href="\/item\/i2">.*c-blue.*<u>this one<\/u>/);
    expect(html('[[lamp#Paper]]')).toMatch(/data-heading="Paper".*<u>A paper lamp › Paper<\/u>/);
  });

  test('to a day work before it has a note', () => {
    expect(html('[[2030-01-12]]')).toMatch(/data-day="2030-01-12" .*href="\/day\/2030-01-12">.*c-pink.*<u>January 12, 2030<\/u>/);
    expect(html('[[2026-03-04]]')).toContain('data-day="2026-03-04"');
    expect(dayLabel(`${today().slice(0, 4)}-01-12`)).toBe('January 12');
  });

  test('to folders, files and what is not there', () => {
    expect(html('[[Projects/Lamps/]]')).toMatch(/data-folder="Projects\/Lamps".*<u>Projects\/Lamps<\/u>/);
    expect(html('[[attachments/2026/01/abcdefghij-plan.pdf]]')).toMatch(/<a data-file href="\/files\/[^"]*" target="_blank" rel="noreferrer">plan\.pdf<\/a>/);
    expect(html('[[a <b>]]')).toBe('<p><a class="wikilink unresolved" data-target="a &lt;b&gt;" href="#" title="Not in your library yet">a &lt;b&gt;</a></p>');
  });

  test('say where they go', () => {
    expect(linkTo({ id: 'i1', type: 'note', heading: 'Paper' })).toEqual({ ref: 'item:i1', item: { type: 'note' }, heading: 'Paper' });
    expect(linkTo({ day: '2026-03-04' })).toEqual({ ref: 'day:2026-03-04' });
    expect(linkTo({ folder: 'A/B' })).toEqual({ ref: 'folder:A/B' });
    expect(linkTo({ target: 'nothing' })).toBeNull();
  });
});

describe('tasks', () => {
  test('have a box before their text, and are faded when done', () => {
    expect(html('- [ ] a\n- [x] b')).toBe(
      '<ul><li class="md-task"><input type="checkbox" aria-label="To do" disabled=""><span class="md-text">a</span></li><li class="md-task" data-done=""><input type="checkbox" aria-label="Done" checked="" disabled=""><span class="md-text">b</span></li></ul>',
    );
    expect(html('> [!green] A\n> - [ ] b')).toContain('<li class="md-task">');
    // With blank lines between them too.
    expect(html('- [ ] a\n\n- [x] b')).toMatch(/<li class="md-task"><input[^>]*><p>a<\/p><div class="md-gap" data-by="list"><\/div><\/li>/);
  });

  test('a due date is said in words', () => {
    const soon = addDays(today(), 3);
    const late = addDays(today(), -3);
    expect(html(`- [ ] Call due:${soon}`)).toContain(`Call <span class="md-due">${dueLabel(soon, today())}</span>`);
    expect(html(`- [ ] Call due:${late} now`)).toContain(`<span class="md-due" data-late>${dueLabel(late, today())}</span> now`);
    expect(html(`- [x] Call due:${late}`)).toContain('<span class="md-due">');
    expect(html('- [ ] Call due:2031-05')).toContain('<span class="md-due">May 2031</span>');
    expect(renderMarkdown('- [ ] Call due:2031-05', () => null)).toContain('<span class="md-due">May 2031</span>');
  });

  test('and only in a task', () => {
    for (const md of ['Call due:2031-05-06', '- Call due:2031-05-06', '- [ ] `due:2031-05-06`', '- [ ] overdue:2031-05-06', '- [ ] due:soon']) expect(html(md)).not.toContain('md-due');
  });
});

test('every block says on which line it starts', () => {
  const md = '# A\n\ntext\nmore\n\n- a\n- b\n    - c\n\n> [!green|half] D\n> e\n>\n> - [ ] f\n\n> [!blue|half] G\n\n```ts\nx\n```\n\n| h |\n| - |\n| i |\n\n$$\ny\n$$\n\n> q\n>\n> r';
  const lines = md.split('\n');
  const found = [...raw(md, { lines: true }).matchAll(/<(\w+)[^>]*?data-line="(\d+)"/g)].map((m) => `${m[1]} ${lines[Number(m[2])]}`);
  expect(found).toEqual([
    'h1 # A',
    'p text',
    'li - a',
    'li - b',
    'li     - c',
    'div > [!green|half] D',
    'p > [!green|half] D',
    'p > e',
    'li > - [ ] f',
    'div > [!blue|half] G',
    'p > [!blue|half] G',
    'pre ```ts',
    'table | h |',
    'div $$',
    'blockquote > q',
    'p > q',
    'p > r',
  ]);
  expect(raw(md)).not.toContain('data-line');
  expect(raw('- [ ] a', { lines: true })).not.toContain('disabled');
});

test('what the text says can’t become part of the page', () => {
  expect(html('[["><script>]]')).not.toContain('<script>');
  expect(html('[[page|<img src=x>]]')).toContain('<u>&lt;img src=x&gt;</u>');
  expect(html('```"><b>\nx\n```')).toContain('data-lang="&quot;&gt;&lt;b&gt;"');
});
