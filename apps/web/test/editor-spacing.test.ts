import { describe, expect, test, vi } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, type StateCommand } from '@codemirror/state';
import { joinAbove, joinBelow, newParagraph } from '../src/editor/paragraphs.ts';
import { blankRun, isSpace, spaceOver } from '../src/editor/spacing.ts';
import { cabinetMarkdown, plainTyping } from '../src/editor/syntax.ts';
import { isLabel, renderMarkdown } from '../src/lib/markdown.ts';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

/** `‸` is the cursor; two of them are a selection. */
function open(text: string) {
  const parts = text.split('‸');
  const doc = parts.join('');
  const from = parts[0]!.length;
  const state = EditorState.create({
    doc,
    selection: EditorSelection.single(from, parts.length > 2 ? from + parts[1]!.length : from),
    extensions: markdown({ base: markdownLanguage, extensions: [plainTyping, cabinetMarkdown], addKeymap: false }),
  });
  ensureSyntaxTree(state, doc.length, 1000);
  return state;
}
const show = (state: EditorState) => `${state.sliceDoc(0, state.selection.main.head)}‸${state.sliceDoc(state.selection.main.head)}`;
/** What the note says after a key, or null when the key isn't for it. */
function press(command: StateCommand, text: string): string | null {
  let state = open(text);
  const done = command({ state, dispatch: (tr) => void (state = tr.state) });
  return done ? show(state) : null;
}

/** The space between blocks while writing, from top to bottom. */
function written(doc: string): string[] {
  const state = open(doc);
  const out: string[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const blank = blankRun(state, n);
    const space = blank ? blank.gaps[n - blank.from] : spaceOver(state, n);
    if (space) out.push(space);
  }
  return out;
}
const read = (doc: string) => [...renderMarkdown(doc, () => null, { note: true }).matchAll(/data-by="(\w+)"/g)].map((m) => m[1]);

const BLOCKS = {
  text: 'Some text.',
  two: 'Two lines\nof text.',
  heading: '# A heading',
  label: '**A bold line:**',
  list: '- one\n- two',
  nested: '1. one\n    - under\n2. two',
  tasks: '- [ ] one\n- [x] two',
  quote: '> A quote\n> on two lines',
  callout: '> [!green] Title\n> Text',
  bare: '> [!blue]\n> Text',
  table: '| a | b |\n| --- | --- |\n| 1 | 2 |',
  code: '```ts\nconst a = 1;\n\nconst b = 2;\n```',
  math: '$$\nx^2\n$$',
  rule: '---',
};
const LISTS = /^(?:list|nested|tasks)$/;
const QUOTES = /^(?:quote|callout|bare)$/;
const TEXT = /^(?:text|two)$/;
/** Right under each other these two are one block, or one paragraph. What is right under a table is another row of it. */
const merge = (a: string, b: string) => [LISTS, QUOTES, TEXT].some((k) => k.test(a) && k.test(b)) || (a === 'table' && /^(?:text|two|label|table|math)$/.test(b)) || (a === 'label' && b === 'label');

const pairs = Object.entries(BLOCKS).flatMap(([a, above]) => Object.entries(BLOCKS).map(([b, below]) => ({ a, above, b, below })));

describe('the space between blocks', () => {
  test('is the same while you write and while you read, for any two blocks', () => {
    for (const { a, above, b, below } of pairs) {
      for (let blank = merge(a, b) ? 1 : 0; blank < 5; blank++) {
        const doc = above + '\n'.repeat(blank + 1) + below;
        expect({ a, b, blank, space: written(doc) }).toEqual({ a, b, blank, space: read(doc) });
      }
    }
  });

  test('is there without a blank line, and one blank line is no more than that', () => {
    for (const { a, above, b, below } of pairs) {
      if (!merge(a, b)) expect([a, b, written(`${above}\n${below}`)]).toEqual([a, b, written(`${above}\n\n${below}`)]);
    }
  });

  test('in coloured blocks, quotes and lists it is the same too', () => {
    for (const doc of [
      '> [!green] Title\n> Text\n> - a\n> - b\n> After',
      '> [!green] Title\n> # Heading\n> Text\n> **Bold**\n> Text',
      '> [!green] Title\n> Text\n>\n> ```\n> a\n>\n> b\n> ```\n> After',
      '> [!green]\n> Text\n>\n>\n> - a\n>     - b',
      '> Quote\n> - a\n> # Heading\n>\n> **Bold**\n>\n> Text',
      '- a\n    - b\n\n    - c\n\n- d\n  more\n\n  ```\n  x\n  ```\n\n  # Heading\n\n  text\n\nAfter',
      '- **bold**\n- **more**\n\n  **bold**\n\n  text',
      'Text\n**Bold**\n**and more**\nText\n**Bold** and not\nText',
      // An equation further down doesn't change what comes before it.
      'Text\n**Bold**\nText\n\n$$\nx\n$$',
    ])
      expect([doc, written(doc)]).toEqual([doc, read(doc)]);
  });

  test('a line that is bold from end to end stands over what follows', () => {
    for (const line of ['**Software Track:**', '**Software Track**:', '__Bold__', '***Bold***', '**Bold *and* more**', '**Bold**  ']) expect([line, isLabel(line)]).toEqual([line, true]);
    for (const line of ['**Team size:** 2–4', '**a** and **b**', '**a** **b**', '*Italic*', '- **Bold**', '****', '** not bold **', 'text **Bold**']) expect([line, isLabel(line)]).toEqual([line, false]);
    expect(written('Text\n\n**Bold**\n\nText')).toEqual(['label', 'heading']);
    expect(written('# Heading\n\n**Bold**\n\n> Quote')).toEqual(['heading', 'heading']);
    expect(written('Text\n**Team size:** 2')).toEqual([]);
  });

  test('the line with the cursor on it is a whole one, and has the space over it that text there would have', () => {
    const rows = (text: string) => {
      const state = open(text);
      const line = state.doc.lineAt(state.selection.main.head).number;
      const { gaps, over } = blankRun(state, line, line)!;
      return [gaps, over];
    };
    expect(rows('# A\n‸')).toEqual([['full'], 'heading']);
    expect(rows('```\na\n```\n‸')).toEqual([['full'], 'block']);
    expect(rows('- a\n‸')).toEqual([['full'], 'text']);
    expect(rows('a\n‸\nb')).toEqual([['full'], null]);
    expect(rows('a\n\n‸\n\nb')).toEqual([['text', 'full', 'text'], null]);
    expect(rows('a\n\n\n‸\n\nb')).toEqual([['full', 'text', 'full', 'text'], null]);
  });
});

describe('Enter', () => {
  const enter = (text: string) => press(newParagraph, text);

  test('starts a new paragraph', () => {
    expect(enter('a‸')).toBe('a\n\n‸');
    expect(enter('# a‸')).toBe('# a\n\n‸');
    expect(enter('a‸ b')).toBe('a\n\n‸b');
    expect(enter('a ‸b‸ c')).toBe('a\n\n‸c');
    expect(enter('a‸\n\nb')).toBe('a\n\n‸\n\nb');
    expect(enter('a‸\n# b')).toBe('a\n\n‸\n\n# b');
    expect(enter('---‸')).toBe('---\n\n‸');
  });

  test('adds an empty line on an empty one', () => {
    expect(enter('‸')).toBe('\n‸');
    expect(enter('a\n\n‸')).toBe('a\n\n\n‸');
    expect(enter('a\n\n‸\n\nb')).toBe('a\n\n\n‸\n\nb');
  });

  test('before the text, one whole line comes over it each time', () => {
    const full = (text: string) => written(text.replace('‸', '')).filter((g) => g === 'full').length;
    for (const start of ['a\n\n‸b', '# a\n‸b', '```\na\n```\n‸b']) {
      for (let text = start, i = 1; i < 5; i++) {
        text = enter(text)!;
        expect([text, full(text)]).toEqual([text, i]);
      }
    }
  });

  test('in the space between two blocks it makes a line there', () => {
    expect(enter('a\n‸\nb')).toBe('a\n\n‸\n\nb');
  });

  test('comes after bold, not in it', () => {
    expect(enter('**a‸**')).toBe('**a**\n\n‸');
    expect(enter('a ***b‸***')).toBe('a ***b***\n\n‸');
    expect(enter('`a‸`')).toBe('`a`\n\n‸');
    expect(enter('**a‸ b**')).toBe('**a\n\n‸b**');
  });

  test('is a line break in code and tables, and a paragraph after code', () => {
    expect(enter('```\na‸\n```')).toBe(null);
    expect(enter('```\na‸')).toBe(null);
    expect(enter('| a |\n| --- |\n| b |‸')).toBe(null);
    expect(enter('```\na\n```‸')).toBe('```\na\n```\n\n‸');
    expect(enter('$$\nx\n$$‸')).toBe('$$\nx\n$$\n\n‸');
  });

  test('lists and quotes have their own', () => {
    expect(enter('- a‸')).toBe(null);
    expect(enter('> a‸')).toBe(null);
  });
});

describe('Backspace and Delete take the space along', () => {
  test('back to where Enter was pressed', () => {
    for (const text of ['a‸', 'a‸b', '# a‸', 'a‸\n\nb', '- a\n\nb‸']) expect(press(joinAbove, press(newParagraph, text)!)).toBe(text);
  });

  test('an empty line more goes first', () => {
    for (const text of ['a\n\n\n‸b', 'a\n‸b', '‸b']) expect(press(joinAbove, text)).toBe(null);
  });

  test('a heading leaves its marks, a line across the page goes, and code stays whole', () => {
    expect(press(joinAbove, 'a\n\n‸## b')).toBe('a‸b');
    expect(press(joinAbove, 'a\n\n---\n\n‸b')).toBe('a\n\n‸b');
    expect(press(joinAbove, '```\na\n```\n\n‸b')).toBe('```\na\n```‸\n\nb');
    expect(press(joinAbove, '```\na\n```\n\n‸')).toBe('```\na\n```‸');
    expect(press(joinAbove, '```\na\n\n‸b\n```')).toBe(null);
  });

  test('Delete joins the one below', () => {
    expect(press(joinBelow, 'a‸\n\nb')).toBe('a‸b');
    expect(press(joinBelow, 'a‸\n\n- b')).toBe('a‸b');
    expect(press(joinBelow, 'a‸\n\n# b')).toBe('a‸b');
    expect(press(joinBelow, 'a‸\n\n---\n\nb')).toBe('a‸\n\nb');
    expect(press(joinBelow, 'a‸\n\n```\nb\n```')).toBe('a‸\n\n```\nb\n```');
    expect(press(joinBelow, 'a‸\nb')).toBe(null);
  });
});

test('the cursor passes over the space between two blocks, and stops at an empty line', () => {
  const stops = (doc: string) => {
    const state = open(doc);
    return Array.from({ length: state.doc.lines }, (_, i) => i + 1).filter((n) => !isSpace(state, n));
  };
  expect(stops('a\n\nb')).toEqual([1, 3]);
  expect(stops('a\n\n\nb')).toEqual([1, 2, 4]);
  expect(stops('a\n\n\n\nb')).toEqual([1, 3, 5]);
  expect(stops('a\n\n')).toEqual([1, 3]);
  expect(stops('```\na\n\nb\n```')).toEqual([1, 2, 3, 4, 5]);
});
