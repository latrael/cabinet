import { describe, expect, test, vi } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState, type StateCommand } from '@codemirror/state';
import { backspace, deleteForward, enter, move, softBreak, textStart } from '../src/editor/lists.ts';
import { cabinetMarkdown, plainTyping } from '../src/editor/syntax.ts';
import { renderMarkdown } from '../src/lib/markdown.ts';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const open = (doc: string, anchor = 0, head = anchor) => EditorState.create({ doc, selection: { anchor, head }, extensions: markdown({ base: markdownLanguage, extensions: [plainTyping, cabinetMarkdown], addKeymap: false }) });

/** Run a key on text where `|` is the cursor (two of them select). `null` when the key is left to the editor's default. */
function press(key: StateCommand, text: string): string | null {
  const parts = text.split('|');
  let state = open(parts.join(''), parts[0].length, parts[0].length + (parts.length > 2 ? parts[1].length : 0));
  const done = key({ state, dispatch: (tr) => (state = tr.state) });
  const { from, to } = state.selection.main;
  const doc = state.doc.toString();
  return done ? (from === to ? `${doc.slice(0, from)}|${doc.slice(from)}` : `${doc.slice(0, from)}|${doc.slice(from, to)}|${doc.slice(to)}`) : null;
}
/** The blocks of a text, outermost first: `BulletList>ListItem>Paragraph`. */
function blocks(doc: string) {
  const out: string[] = [];
  ensureSyntaxTree(open(doc), doc.length, 1000)!.iterate({
    enter(n) {
      if (!/^(?:Paragraph|.*Heading\d|CodeBlock|FencedCode|HorizontalRule|ListItem)$/.test(n.name) || (n.name === 'ListItem' && n.node.getChild('Paragraph'))) return;
      const path = [n.name];
      for (let p = n.node.parent; p?.parent; p = p.parent) path.unshift(p.name);
      out.push(`${path.join('>')} ${JSON.stringify(doc.slice(n.from, n.to))}`);
    },
  });
  return out;
}
const html = (md: string) => renderMarkdown(md, () => null, { note: true }).replace(/\n|<div class="md-gap"[^>]*><\/div>/g, '');

describe('a line never changes the one above it', () => {
  test('no headings from what is typed under a line', () => {
    for (const under of ['-', '--', '=', '===', '- ']) expect(blocks(`Buy milk\n${under}`).join()).not.toContain('Heading');
    expect(blocks('Buy milk\n---')).toEqual(['Paragraph "Buy milk"', 'HorizontalRule "---"']);
    expect(blocks('#')).toEqual(['Paragraph "#"']);
    expect(blocks('# ')).toEqual(['ATXHeading1 "# "']);
    expect(html('Buy milk\n---')).toBe('<p>Buy milk</p><hr>');
    expect(html('Buy milk\n===')).toBe('<p>Buy milk<br>===</p>');
    expect(html('Total\n-')).toBe('<p>Total<br>-</p>');
  });

  test('text under a list or a quote is its own paragraph', () => {
    expect(blocks('- a\ntext')).toEqual(['BulletList>ListItem>Paragraph "a"', 'Paragraph "text"']);
    expect(blocks('- a\n    - b\n  text')).toEqual(['BulletList>ListItem>Paragraph "a"', 'BulletList>ListItem>BulletList>ListItem>Paragraph "b"', 'BulletList>ListItem>Paragraph "text"']);
    expect(blocks('> q\ntext')).toEqual(['Blockquote>Paragraph "q"', 'Paragraph "text"']);
    expect(html('- a\ntext')).toBe('<ul><li>a</li></ul><p>text</p>');
    expect(html('1. a\n2. b\ntext\n3. c')).toBe('<ol><li>a</li><li>b</li></ol><p>text</p><ol start="3"><li>c</li></ol>');
    expect(html('> q\ntext')).toBe('<blockquote><p>q</p></blockquote><p>text</p>');
    expect(html('- a\n  more\n    - b\n\n  last')).toContain('more');
    expect(html('- a\n  more')).toBe('<ul><li>a<br>more</li></ul>');
  });

  test('spaces do not make code', () => {
    expect(blocks('    text')).toEqual(['Paragraph "text"']);
    expect(html('one\n\n    text')).toMatch(/^<p>one<\/p><p>\s*text<\/p>$/);
    expect(html('```\n    text\n```')).toContain('<code>    text');
  });

  test('saved pages keep standard Markdown', () => {
    expect(renderMarkdown('Title\n===', () => null)).toContain('<h1>Title</h1>');
    expect(renderMarkdown('- a\nb', () => null)).toContain('<li>a\nb</li>');
  });
});

describe('Enter', () => {
  const t = (from: string, to: string | null) => expect(press(enter, from)).toBe(to);
  test('goes on with the list', () => {
    t('- a|', '- a\n- |');
    t('- a| b', '- a\n- |b');
    t('- |a', '- \n- |a');
    t('* [x] a|', '* [x] a\n* [ ] |');
    t('1. a|\n2. b', '1. a\n2. |\n3. b');
    t('9) a|\n10) b', '9) a\n10) |\n11) b');
    t('- a\n    - b|', '- a\n    - b\n    - |');
    t('- a\n\n- b|', '- a\n\n- b\n- |');
    t('- a\n  more|', '- a\n  more\n- |');
    t('- a|bc|d', '- a\n- |d');
    t('> - a|', '> - a\n> - |');
  });
  test('leaves it from an empty item, a level at a time', () => {
    t('- |', '|');
    t('text\n- |', 'text\n|');
    t('- a\n- |', '- a\n\n|');
    t('- a\n- b\n- |', '- a\n- b\n\n|');
    t('- a\n- |\n- c', '- a\n\n|\n\n- c');
    t('- a\n    - |', '- a\n- |');
    t('1. a\n    - b\n    - |\n2. c', '1. a\n    - b\n2. |\n3. c');
    t('1. a\n2. |\n3. c', '1. a\n\n|\n\n2. c');
    t('- [ ] a\n- [ ] |', '- [ ] a\n\n|');
    t('> - a\n> - |', '> - a\n>\n> |');
  });
  test('quotes', () => {
    t('> a|', '> a\n> |');
    t('>a|', '>a\n> |');
    t('> a\n> |', '> a\n\n|');
    t('> > a\n> > |', '> > a\n>\n> |');
    t('> |', '|');
  });
  test('is the usual one everywhere else', () => {
    for (const s of ['a|', '|', '|- a', '# a|', '```\n- a|\n```', '$$\n- a|\n$$', 'a\n-|', '---|']) t(s, null);
  });
  test('two lists with a blank line between them keep their own numbers', () => {
    t('1. a|\n\n1. b', '1. a\n2. |\n\n1. b');
  });
});

test('Shift-Enter stays in the item', () => {
  const t = (from: string, to: string | null) => expect(press(softBreak, from)).toBe(to);
  t('- a|', '- a\n  |');
  t('10. a|', '10. a\n    |');
  t('- [ ] a|', '- [ ] a\n  |');
  t('> a|', '> a\n> |');
  t('a|', null);
  expect(press(enter, '- a\n  |')).toBe('- a\n- |');
});

test('Backspace takes the bullet away and leaves no spaces', () => {
  const t = (from: string, to: string | null) => expect(press(backspace, from)).toBe(to);
  t('- |', '|');
  t('- a\n- |', '- a\n|');
  t('- a\n- |b', '- a\n|b');
  t('- [ ] |b', '|b');
  t('- a\n    - |b', '- a\n- |b');
  t('- a\n  |more', '- a|more');
  t('- a\n\n  |more', '- a\n  |more');
  t('> |a', '|a');
  t('> > |a', '> |a');
  t('- a|', null);
  t('a\n|b', null);
});

test('Delete joins the next item without its bullet', () => {
  expect(press(deleteForward, '- a|\n- b')).toBe('- a|b');
  expect(press(deleteForward, '- a|\n- [ ] b')).toBe('- a|b');
  expect(press(deleteForward, 'a|\nb')).toBe(null);
});

describe('Tab', () => {
  const t = (from: string, to: string | null) => expect(press(move(1), from)).toBe(to);
  test('goes under the item above, once', () => {
    t('- a\n- b|', '- a\n    - b|');
    t('- a\n    - b|', '- a\n    - b|');
    t('- a|', '- a|');
    t('- a\n  - x\n- b|', '- a\n  - x\n  - b|');
    t('100. a\n101. b|', '100. a\n     1. b|');
    t('1. a\n2. b|\n3. c', '1. a\n    1. b|\n2. c');
    t('- a\n- b|\n    - c\n- d', '- a\n    - b|\n        - c\n- d');
    t('- a\n- |b\n- c|\n- d', '- a\n    - |b\n    - c|\n- d');
    t('a|', null);
  });
  test('Shift-Tab comes back out', () => {
    const back = (from: string, to: string | null) => expect(press(move(-1), from)).toBe(to);
    back('- a\n    - b|', '- a\n- b|');
    back('- a|', '- a|');
    back('- a\n        - b|', '- a\n- b|'); // too far in for Markdown
    back('1. a\n    - b|\n2. c', '1. a\n2. b|\n3. c');
    back('- a\n    - b|\n        - c', '- a\n- b|\n    - c');
    back('a|', null);
  });
});

test('where the text of a line starts', () => {
  const at = (doc: string, n: number) => {
    const s = open(doc);
    ensureSyntaxTree(s, doc.length, 1000);
    const l = s.doc.line(n);
    return textStart(s, l) - l.from;
  };
  expect(at('- a', 1)).toBe(2);
  expect(at('- [ ] a', 1)).toBe(6);
  expect(at('- a\n    1. b', 2)).toBe(7);
  expect(at('- a\n  b', 2)).toBe(2);
  expect(at('> a', 1)).toBe(2);
  expect(at('    a', 1)).toBe(0);
  expect(at('```\n- a\n```', 2)).toBe(0);
});
