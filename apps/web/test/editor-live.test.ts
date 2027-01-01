import { describe, expect, test, vi } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { PIECE, sourceColumn } from '../src/editor/blocks.ts';
import { quoteMarks, textStart } from '../src/editor/lists.ts';
import { blockMenu } from '../src/editor/slash.ts';
import { daysFor, linkSuggestions } from '../src/editor/suggest.ts';
import { cabinetMarkdown, plainTyping } from '../src/editor/syntax.ts';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const open = (doc: string) => {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: [plainTyping, cabinetMarkdown], addKeymap: false }) });
  ensureSyntaxTree(state, doc.length, 1000);
  return state;
};
/** The text of a line from where it starts. */
const textOf = (doc: string, n = 1) => {
  const state = open(doc);
  const line = state.doc.line(n);
  return line.text.slice(textStart(state, line) - line.from);
};

describe('where the text of a line starts', () => {
  test('after everything that is drawn in front of it', () => {
    expect(textOf('- a')).toBe('a');
    expect(textOf('- [ ] a')).toBe('a');
    expect(textOf('> a')).toBe('a');
    expect(textOf('> - a')).toBe('a');
    expect(textOf('> - [x] a')).toBe('a');
    expect(textOf('> > a')).toBe('a');
    expect(textOf('> - a\n>     - [ ] b', 2)).toBe('b');
    expect(textOf('> - a\n>   b', 2)).toBe('b');
  });

  test('what only looks like a mark is text', () => {
    expect(textOf('-')).toBe('-');
    expect(textOf('> -')).toBe('-');
    expect(textOf('```\n> a\n```', 2)).toBe('> a');
    expect(textOf('> ```\n> > a\n> ```', 2)).toBe('> a');
    const state = open('> ```\n> > a\n> ```');
    expect(quoteMarks(state, state.doc.line(2))).toEqual({ depth: 1, end: 8 });
  });
});

describe('from a click to a place in the Markdown', () => {
  const at = (source: string, seen: string) => {
    const i = sourceColumn(source, seen);
    return `${source.slice(0, i)}|${source.slice(i)}`;
  };
  test('marks in between don’t count', () => {
    expect(at('plain text', 'plain')).toBe('plain| text');
    expect(at('a **bold** word', 'a bo')).toBe('a **bo|ld** word');
    expect(at('a **bold** word', 'a bold w')).toBe('a **bold** w|ord');
    expect(at('`code` and ==more==', 'code and m')).toBe('`code` and ==m|ore==');
    expect(at('anything', '')).toBe('|anything');
  });
  test('the address of a link is skipped', () => {
    expect(at('see [the lamp](https://example.com/a-nice-one) and on', 'see the lamp an')).toBe('see [the lamp](https://example.com/a-nice-one) an|d on');
    expect(at('see [**it**](https://example.com/n)now', 'see itn')).toBe('see [**it**](https://example.com/n)n|ow');
  });
  test('links to items, equations and dates are one piece', () => {
    expect(at('by [[mina-okafor]] and me', `by ${PIECE} an`)).toBe('by [[mina-okafor]] an|d me');
    expect(at('$a+b$ is [[c|d]] now', `${PIECE} is ${PIECE} n`)).toBe('$a+b$ is [[c|d]] n|ow');
    expect(at('Call due:2026-01-12 first', `Call ${PIECE} f`)).toBe('Call due:2026-01-12 f|irst');
  });
});

describe('days to link to', () => {
  const now = '2026-12-31'; // a Thursday
  const t = (q: string) => daysFor(q, now).map((d) => `${d.name} ${d.day}`);
  test('by what they are called', () => {
    expect(t('')).toEqual(['Today 2026-12-31', 'Tomorrow 2027-01-01']);
    expect(t('to')).toEqual(['Today 2026-12-31', 'Tomorrow 2027-01-01']);
    expect(t('tom')).toEqual(['Tomorrow 2027-01-01']);
    expect(t('yes')).toEqual(['Yesterday 2026-12-30']);
    expect(t('fri')).toEqual(['Friday 2027-01-01']);
    expect(t('Thursday')).toEqual(['Thursday 2027-01-07']);
    expect(t('t')).toHaveLength(2);
    expect(t('paper')).toEqual([]);
  });
  test('by their date, the nearest one', () => {
    expect(t('2026-02-03').map((d) => d.slice(-10))).toEqual(['2026-02-03']);
    expect(t('jan 12').map((d) => d.slice(-10))).toEqual(['2027-01-12']);
    expect(t('12 january').map((d) => d.slice(-10))).toEqual(['2027-01-12']);
    expect(t('dec 3').map((d) => d.slice(-10))).toEqual(['2026-12-03']);
    expect(t('jan 42')).toEqual([]);
    expect(t('may')).toEqual([]);
  });
});

describe('@', () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(new URL(url, 'http://x').searchParams.get('q') ?? '');
    const items = /lamp/.test(url) ? [{ id: 'i1', slug: 'lamp', title: 'A paper lamp', type: 'note', kind: 'project', path: 'notes/Projects/lamp.md' }] : [];
    return new Response(JSON.stringify({ items }), { headers: { 'content-type': 'application/json' } });
  });
  const rows = async (doc: string, pos = doc.length) => {
    const r = await linkSuggestions({ folders: true })(new CompletionContext(open(doc), pos, false));
    return r && { from: r.from, rows: r.options.map((o) => `${o.label} (${o.detail})`) };
  };

  test('opens at the start of a word', async () => {
    expect(await rows('@lamp')).toEqual({ from: 0, rows: ['A paper lamp (Project)'] });
    expect(await rows('ask (@lamp')).toEqual({ from: 5, rows: ['A paper lamp (Project)'] });
    expect(await rows('- [ ] see @lamp')).toMatchObject({ from: 10 });
    expect(await rows('see [[lamp')).toMatchObject({ from: 6 });
  });

  test('not in an address, in code or after a space', async () => {
    asked.length = 0;
    for (const doc of ['mina@lamp', 'mina.o@lamp.example', '@ ', 'a @ b']) expect(await rows(doc)).toBeNull();
    expect(await rows('`@lamp`', 6)).toBeNull();
    expect(await rows('```\n@lamp\n```', 9)).toBeNull();
    expect(await rows('<https://x.example/@lamp>', 24)).toBeNull();
    expect(asked).toEqual([]);
  });

  test('closes when the sentence goes on', async () => {
    expect(await rows('@paper lamp')).toMatchObject({ rows: ['A paper lamp (Project)'] });
    expect(await rows('@lamp for her')).toBeNull();
  });

  test('offers a new note when nothing else fits, for a name', async () => {
    expect(await rows('@Shop list')).toEqual({ from: 0, rows: ['New note “Shop list” (made when you open it)'] });
    expect(await rows('@home I would like')).toBeNull();
    expect((await rows('@tod'))!.rows[0]).toMatch(/^Today/);
  });
});

test('the colours and widths of a block', () => {
  const rows = (doc: string, pos = doc.length) => blockMenu(new CompletionContext(open(doc), pos, false))?.options.map((o) => o.label);
  expect(rows('> [!')).toHaveLength(9);
  expect(rows('> [!g')).toEqual(['Green', 'Gold', 'Gray']);
  expect(rows('> [!green] A', 9)).toHaveLength(9);
  expect(rows('> [!green|')).toEqual(['half', 'third', 'full']);
  expect(rows('> [!warn')).toBeUndefined();
  expect(rows('a [!g')).toBeUndefined();
});
