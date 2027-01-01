import { describe, expect, test } from 'vitest';
import { extractLinks, linkSentence, linkKey, openLinkQuery, rewriteLinks } from '../src/links.ts';

describe('wikilinks', () => {
  test('extracts links, aliases, headings and embeds', () => {
    const links = extractLinks('See [[a-note]], [[B Note|bee]] and [[c#Section|sea]]. ![[attachments/2026/01/x.png]]');
    expect(links.map((l) => [l.target, l.alias, l.heading, l.embed])).toEqual([
      ['a-note', undefined, undefined, false],
      ['B Note', 'bee', undefined, false],
      ['c', 'sea', 'Section', false],
      ['attachments/2026/01/x.png', undefined, undefined, true],
    ]);
  });

  test('ignores links in code', () => {
    const t = 'Real [[one]]\n```\n[[fake]]\n```\nand `[[inline]]` and [[two]]';
    expect(extractLinks(t).map((l) => l.target)).toEqual(['one', 'two']);
  });

  test('link keys normalize case, folders and .md', () => {
    expect(linkKey('Notes/My Note.md')).toBe('my note');
    expect(linkKey('  Reading-Corner ')).toBe('reading-corner');
  });

  test('rewrite keeps alias and heading', () => {
    const r = rewriteLinks('[[old]] [[Old Title|x]] [[old#h]] [[other]] ![[old]] ![[old.png]]', ['old', 'Old Title', 'old.png'], 'new');
    expect(r.text).toBe('[[new]] [[new|x]] [[new#h]] [[other]] ![[new]] ![[old.png]]');
    expect(r.count).toBe(4);
  });

  test('open link query for autocomplete', () => {
    expect(openLinkQuery('hello [[wor', 11)).toEqual({ from: 8, query: 'wor' });
    expect(openLinkQuery('hello [[done]] x', 16)).toBeNull();
  });
});

describe('the sentence a link is in', () => {
  const sentence = (text: string, max?: number) => linkSentence(text, extractLinks(text)[0], max);
  test('is the one around it, without what the line starts with', () => {
    expect(sentence('Six people, one oven. The timing comes from [[sourdough-log]]. Grew out of [[idea-shared-oven]].')).toBe('The timing comes from [[sourdough-log]].');
    expect(sentence('First line.\n\n- [ ] Ask [[theo-lindqvist|Theo]] about the hall key\n- [ ] Something else')).toBe('Ask [[theo-lindqvist|Theo]] about the hall key');
    expect(sentence('> [!blue|half] How [[light]] works')).toBe('How [[light]] works');
    expect(sentence('See [[a.b. c]]! Then go on.')).toBe('See [[a.b. c]]!');
  });
  test('is nothing when the link stands alone', () => {
    expect(sentence('1. [[lecture-1|What a wall does]]')).toBeUndefined();
    expect(sentence('Read this.\n\n[[vinyl-care]]')).toBeUndefined();
  });
  test('is cut around the link when it is very long, and never through another link', () => {
    const long = `${'before '.repeat(60)}[[lamp]] ${'after '.repeat(10)}[[a note with a long name]] ${'after '.repeat(60)}`;
    const cut = sentence(long, 140)!;
    expect(cut.length).toBeLessThan(200);
    expect(cut).toMatch(/^…before .*\[\[lamp\]\] after .*…$/);
    expect(cut.split('[[').length).toBe(cut.split(']]').length);
  });
});
