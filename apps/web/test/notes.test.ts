import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { NotesTree } from '@cabinet/core/notes';
import { fileLabel, headings, INLINE_MATH, linkParts, renderMarkdown, sectionUnder } from '../src/lib/markdown.ts';
import { ancestors, notesIn, treeRows } from '../src/notes/rows.ts';
import { closeTabs, folderTab, moveFolderTabs, noteKey, replaceTab, showTab, type TabState } from '../src/shell/tabs.ts';
import { fillTemplate, isoDate } from '../src/notes/templates.ts';
import { folderAndContents } from '../src/notes/actions.ts';
import { dropDrafts, forgetDrafts, holdView, leftDrafts, newView, readDrafts, sameText, writeDraft } from '../src/notes/drafts.ts';
import { startingPoint } from '../src/notes/useNoteText.ts';

// There is no DOM here. What the sanitizer removes is tested in a browser (e2e/notes.spec.ts).
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const [a, b, c] = ['a', 'b', 'c'].map(noteKey);
const econ = folderTab('Econ');
const state = (tabs: string[], active: string | null): TabState => ({ tabs, active });

describe('tabs', () => {
  test('a note opens in the current tab, or in a new one next to it', () => {
    expect(showTab(state([], null), a, false)).toEqual(state([a], a));
    expect(showTab(state([a, b], a), c, false)).toEqual(state([c, b], c));
    expect(showTab(state([a, b], a), c, true)).toEqual(state([a, c, b], c));
    expect(showTab(state([a, b], a), b, true)).toEqual(state([a, b], b)); // already open: just go there
    const same = state([a], a);
    expect(showTab(same, a, false)).toBe(same);
  });

  test('closing the current tab goes right, then left, then nowhere', () => {
    expect(closeTabs(state([a, b, c], b), (k) => k === b)).toEqual(state([a, c], c));
    expect(closeTabs(state([a, b, c], c), (k) => k === c)).toEqual(state([a, b], b));
    expect(closeTabs(state([a], a), (k) => k === a)).toEqual(state([], null));
    expect(closeTabs(state([a, b], b), (k) => k === a)).toEqual(state([b], b));
  });

  test('folder tabs follow a rename, and only that folder', () => {
    const s = state([econ, folderTab('Econ/Week 1'), folderTab('Economics'), a], folderTab('Econ/Week 1'));
    expect(moveFolderTabs(s, 'Econ', 'School/Econ')).toEqual(state([folderTab('School/Econ'), folderTab('School/Econ/Week 1'), folderTab('Economics'), a], folderTab('School/Econ/Week 1')));
  });

  test('another spelling of something open joins its tab', () => {
    expect(replaceTab(state([a, 'item:slug'], 'item:slug'), 'item:slug', a)).toEqual(state([a], a));
    expect(replaceTab(state(['item:slug'], 'item:slug'), 'item:slug', a)).toEqual(state([a], a));
  });
});

describe('the tree', () => {
  const note = (id: string, title: string, folder: string) => ({ id, slug: id, title, folder, updated: '', created: '' });
  const tree: NotesTree = {
    folders: ['Econ', 'Econ/Week 10', 'Econ/Week 2', 'Economics'],
    notes: [note('1', 'Zebra', ''), note('2', 'apple', ''), note('3', 'Supply', 'Econ/Week 2'), note('4', 'Demand', 'Econ'), note('5', 'Other', 'Economics')],
  };
  const draw = (open: string[]) => treeRows(tree, (f) => open.includes(f)).map((r) => '  '.repeat(r.depth) + (r.kind === 'folder' ? `${r.name}/ ${r.notes}` : r.note.title));

  test('folders first, by name with numbers in order; closed folders hide what is in them', () => {
    expect(draw([])).toEqual(['Econ/ 2', 'Economics/ 1', 'apple', 'Zebra']);
    expect(draw(['Econ', 'Econ/Week 2'])).toEqual(['Econ/ 2', '  Week 2/ 1', '    Supply', '  Week 10/ 0', '  Demand', 'Economics/ 1', 'apple', 'Zebra']);
  });

  test('counts and parents', () => {
    expect(notesIn(tree, 'Econ')).toBe(2);
    expect(ancestors('Econ/Week 2')).toEqual(['Econ', 'Econ/Week 2']);
    expect(ancestors('')).toEqual([]);
  });
});

test('templates fill in the title, date and time', () => {
  const now = new Date(2026, 0, 5, 9, 7);
  expect(isoDate(now)).toBe('2026-01-05');
  expect(fillTemplate('{{title}} on {{ date }} at {{TIME}}, {{other}}', 'Lecture $1', now)).toBe('Lecture $1 on 2026-01-05 at 09:07, {{other}}');
});

test('blank lines around a note are not an edit, indentation is', () => {
  expect(sameText('\n\nHello\n', 'Hello')).toBe(true);
  expect(sameText('    code', 'code')).toBe(false);
});

describe('Markdown in notes', () => {
  const none = () => null;
  const html = (md: string) => renderMarkdown(md, none, { note: true });

  test('the parts of a link', () => {
    expect(linkParts('elasticity#Formula|the formula')).toEqual({ target: 'elasticity', heading: 'Formula', arg: 'the formula' });
    expect(linkParts('attachments/2026/12/a#1.png|300')).toEqual({ target: 'attachments/2026/12/a#1.png', heading: undefined, arg: '300' });
    expect(fileLabel('attachments/2026/12/ab12cd34ef-lecture-1.pdf')).toBe('lecture-1.pdf');
  });

  test('money is not an equation', () => {
    expect(INLINE_MATH.test('$5 and $10')).toBe(false);
    expect(INLINE_MATH.exec('$x^2$ and')?.[1]).toBe('x^2');
    expect(html('It costs $5 or $10.')).not.toContain('katex');
    expect(html('So $P = MC$ here.')).toContain('katex');
    expect(html('$$\n\\frac{a}{b}\n$$')).toContain('katex-display');
  });

  test('a mistake in an equation shows the equation', () => {
    expect(html('$\\frac{a$')).toContain('\\frac{a');
  });

  test('highlights, callouts and embeds', () => {
    expect(html('a ==big **idea**== here')).toContain('<mark>big <strong>idea</strong></mark>');
    expect(html('> [!warning] Careful\n> Mind the *units*.')).toMatch(/class="callout c-orange".*Careful.*<em>units<\/em>/s);
    expect(html('![[attachments/2026/12/graph.png|300]]')).toMatch(/<img src="\/files\/attachments\/2026\/12\/graph\.png"[^>]*width:300px/);
    expect(html('![[attachments/2026/12/slides.pdf]]')).toContain('<iframe class="embed-pdf"');
    expect(html('![](https://youtu.be/dQw4w9WgXcQ?t=42)')).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&amp;start=42');
    expect(html('[[Econ/Week 1/]]')).toContain('data-folder="Econ/Week 1"');
  });

  test('headings and sections, not fooled by code', () => {
    const md = '# One\ntext\n```\n# not one\n```\n## Two\nmore\n### Deep\nx\n## Three\nend';
    expect(headings(md).map((h) => h.text)).toEqual(['One', 'Two', 'Deep', 'Three']);
    expect(sectionUnder(md, 'two')).toBe('## Two\nmore\n### Deep\nx\n');
    expect(sectionUnder(md, 'nope')).toBeNull();
  });
});

describe('edits kept in the browser', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    // `Object.keys(localStorage)` lists the keys, as in a browser.
    vi.stubGlobal(
      'localStorage',
      new Proxy({} as Storage, {
        get: (_, k) => ({ getItem: (x: string) => store.get(x) ?? null, setItem: (x: string, v: string) => void store.set(x, v), removeItem: (x: string) => void store.delete(x) })[k as 'getItem'],
        ownKeys: () => [...store.keys()],
        getOwnPropertyDescriptor: (_, k) => ({ value: store.get(k as string), enumerable: true, configurable: true }),
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const item = { title: 'Lecture', body: 'one\n' };
  const other = (page: string, d: object, id = 'n1') => store.set(`cabinet.draft.${id}~${page}`, JSON.stringify({ text: 'one', base: 'one', title: 'Lecture', baseTitle: 'Lecture', at: 1, ...d }));

  test('nothing kept: the note as it is', () => {
    expect(startingPoint('n1', item)).toEqual({ text: 'one', base: 'one\n', name: null, used: [] });
  });

  test('each browser tab keeps its own; the newest comes up first and the other waits', () => {
    other('aaa', { text: 'one, from tab A', at: 5 });
    other('bbb', { text: 'one, from tab B', at: 9 });
    other('aaa', { text: 'another note', at: 99 }, 'n12');
    const start = startingPoint('n1', item);
    expect(start).toMatchObject({ text: 'one, from tab B', base: 'one' });
    expect(writeDraft('n1', { text: start.text, base: start.base, title: 'Lecture', baseTitle: 'Lecture' })).toBe(true);
    dropDrafts('n1', start.used);
    expect(readDrafts('n1').map((d) => d.text)).toEqual(['one, from tab B', 'one, from tab A']);
    writeDraft('n1', null); // saved
    expect(startingPoint('n1', { ...item, body: start.text }).text).toBe('one, from tab A');
  });

  test('a draft the note already has is dropped, one with a new title is not', () => {
    other('aaa', { at: 5 });
    expect(startingPoint('n1', item)).toMatchObject({ text: 'one', name: null, used: ['cabinet.draft.n1~aaa'] });
    other('aaa', { title: 'Lecture 4', at: 5 });
    expect(startingPoint('n1', item)).toMatchObject({ text: 'one', name: 'Lecture 4' });
    expect(startingPoint('n1', { ...item, title: 'Lecture 4' })).toMatchObject({ name: null });
  });

  test('a day that was open twice gets everything that was typed', () => {
    const merge = (base: string, mine: string, theirs: string) => theirs.trimEnd() + mine.slice(base.length) + '\n';
    other('aaa', { text: 'one\nfrom Home', at: 5 });
    other('bbb', { text: 'one\nfrom the page', at: 9 });
    const start = startingPoint('n1', item, merge);
    expect(start.text).toBe('one\nfrom Home\nfrom the page');
    expect(start.used).toHaveLength(2);
  });

  test('each view has its own, and only the ones that are closed are taken over', () => {
    const [home, page] = [newView(), newView()];
    const draft = (text: string) => ({ text, base: 'one', title: 'Lecture', baseTitle: 'Lecture' });
    const close = holdView(home);
    writeDraft('n1', draft('from Home'), home);
    writeDraft('n1', draft('from the page'), page);
    expect(readDrafts('n1')).toHaveLength(2);
    expect(leftDrafts('n1').map((d) => d.text)).toEqual(['from the page']);
    close();
    expect(leftDrafts('n1')).toHaveLength(2);
    dropDrafts('n1', readDrafts('n1').map((d) => d.key), page);
    expect(readDrafts('n1').map((d) => d.text)).toEqual(['from the page']);
  });

  test('discarding one text keeps the other', () => {
    other('aaa', { text: 'A' });
    other('bbb', { text: 'B' });
    forgetDrafts('n1', 'A\n');
    expect(readDrafts('n1').map((d) => d.text)).toEqual(['B']);
    forgetDrafts('n1');
    expect(store.size).toBe(0);
  });

  test('a full or broken store is not an error', () => {
    store.set('cabinet.draft.n1~aaa', '{"text":');
    expect(readDrafts('n1')).toEqual([]);
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('QuotaExceededError'); } });
    expect(writeDraft('n1', { text: 'x', base: '', title: '', baseTitle: '' })).toBe(false);
  });
});

test('deleting a folder says what goes with it', () => {
  const say = (notes: number, archived: number, files: number) => folderAndContents('Econ', { notes, archived, files });
  expect(say(0, 0, 0)).toBe('the empty folder “Econ”');
  expect(say(1, 0, 0)).toBe('“Econ” and the note in it');
  expect(say(3, 1, 0)).toBe('“Econ” and the 3 notes in it (1 archived)');
  expect(say(2, 2, 2)).toBe('“Econ”, the 2 notes in it (all archived) and 2 other files');
  expect(say(0, 0, 1)).toBe('“Econ” and one other file');
});
