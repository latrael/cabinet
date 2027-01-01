// The parts of a page that need no browser: what is read from a field, who links here, and the small drawing.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_KINDS } from '@cabinet/core/kinds';
import type { Backlink, ItemSummary, OutLink } from '../src/lib/api.ts';
import { editOpenText, holdText } from '../src/lib/open-text.ts';
import { choose, cut, place, room, SIZE } from '../src/page/graph.ts';
import { linksFrom, linksHere, plainSentence, withRelated } from '../src/page/links.ts';
import { fieldsPointingAt, readProgress, readUrl, shortUrl, withLink, withoutValue } from '../src/page/model.ts';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const item = (id: string, more: Partial<ItemSummary> = {}): ItemSummary => ({
  id,
  slug: id,
  path: `notes/${id}.md`,
  type: 'note',
  title: id,
  status: 'library',
  created: '2026-03-01T10:00:00Z',
  updated: '2026-03-01T10:00:00Z',
  tags: [],
  collections: [],
  ...more,
});

describe('fields', () => {
  test('a list of links gets each item once, however it is written', () => {
    expect(withLink(undefined, 'mina')).toEqual(['[[mina]]']);
    expect(withLink('[[Mina|My friend]]', 'mina')).toEqual(['[[Mina|My friend]]']);
    expect(withLink(['[[mina]]'], 'theo')).toEqual(['[[mina]]', '[[theo]]']);
  });

  test('taking the last value out leaves no empty field behind', () => {
    expect(withoutValue(['[[mina]]', '[[theo]]'], '[[mina]]')).toEqual(['[[theo]]']);
    expect(withoutValue('[[mina]]', '[[mina]]')).toBeNull();
  });

  test('progress is read the way people write it', () => {
    expect(readProgress('4/12')).toBe('4/12');
    expect(readProgress(' 4 of 12 ')).toBe('4/12');
    expect(readProgress('12')).toBe('0/12');
    expect(readProgress('15/12')).toBe('12/12');
    for (const no of ['', 'soon', '3/0', '-1/4', '4/']) expect(readProgress(no)).toBeNull();
  });

  test('a web address may leave out its start, and nothing that runs gets in', () => {
    expect(readUrl('example.test/a b')).toBeNull();
    expect(readUrl(' example.test/shop ')).toBe('https://example.test/shop');
    expect(readUrl('http://example.test')).toBe('http://example.test');
    expect(readUrl('mailto:mina@example.test')).toBe('mailto:mina@example.test');
    for (const no of ['', 'javascript:alert(1)', 'data:text/html,x', 'https://']) expect(readUrl(no)).toBeNull();
    expect(shortUrl('https://www.example.test/shop/')).toBe('example.test/shop');
  });
});

describe('links', () => {
  const field = { id: 'people', label: 'People', type: 'items' as const };
  const link = (from: ItemSummary, context?: string): Backlink => ({ sourceId: from.id, kind: 'link', context, item: from });

  test('the sentence a link is in reads like a sentence', () => {
    const titles = new Map([['how-rooms-sound', 'How rooms sound']]);
    expect(plainSentence('Notes for [[how-rooms-sound]], with **bold** parts.', titles)).toBe('Notes for How rooms sound, with bold parts.');
    expect(plainSentence('See [[theo-park|Theo]] and [[old-hi-fi]].')).toBe('See Theo and old hi fi.');
    expect(plainSentence('Ask [[theo-park]] due:2026-03-09')).toBe('Ask theo park');
  });

  test('a page that links here twice is one row, with its sentence and its fields, newest first', () => {
    const kinds = [...DEFAULT_KINDS.filter((k) => k.id !== 'project'), { ...DEFAULT_KINDS.find((k) => k.id === 'project')!, fields: [field] }];
    const project = item('studio', { kind: 'project', fields: { people: ['[[mina]]'] } });
    const note = item('diary', { updated: '2026-04-01T10:00:00Z' });
    const rows = linksHere([link(project), link(project, 'Ask [[mina]] first.'), link(note, 'Met [[mina]].')], { slug: 'mina', title: 'Mina' }, kinds);
    expect(rows.map((r) => [r.item.id, r.sentence, r.fields.map((f) => f.id)])).toEqual([
      ['diary', 'Met Mina.', []],
      ['studio', 'Ask Mina first.', ['people']],
    ]);
    expect(fieldsPointingAt(project, { fields: [field] }, 'someone-else')).toEqual([]);
  });

  test('links from here leave out files and the page itself, and put what is missing last', () => {
    const out = (target: string, to?: ItemSummary) => ({ target, targetId: to?.id ?? null, kind: 'link', item: to }) as OutLink;
    const mina = item('mina');
    const list = linksFrom([out('Not yet'), out('mina', mina), out('Mina', mina), out('attachments/a.png'), out('here', item('here'))], 'here');
    expect(list.map((o) => o.target)).toEqual(['mina', 'Not yet']);
  });

  test('linking adds a line under Related, before what came from the web', () => {
    const once = withRelated('My words.\n\n## Content\n\nTheir words.\n', 'mina');
    expect(once).toMatch(/My words\.\n+## Related\n+- \[\[mina\]\]\n+## Content\n+Their words\./);
    expect(withRelated(once, 'theo')).toMatch(/- \[\[mina\]\]\n- \[\[theo\]\]\n+## Content/);
  });
});

describe('the text that is open', () => {
  test('a change goes into it, and only while it is open', async () => {
    let text = 'One';
    const write = vi.fn(async (t: string) => void (text = t));
    const letGo = holdText(['a', 'day:2026-03-09'], { read: () => text, write });
    await editOpenText('day:2026-03-09', (t) => `${t} two`);
    expect(text).toBe('One two');
    // A change that doesn't fit the text is for the server to judge.
    expect(editOpenText('a', () => null)).toBeNull();
    expect(editOpenText('b', (t) => t)).toBeNull();
    letGo();
    expect(editOpenText('a', (t) => `${t} three`)).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  test('moving from one place to another never leaves it without an owner', () => {
    const [first, second] = ['first', 'second'].map((t) => ({ read: () => t, write: vi.fn(async () => {}) }));
    const letGo = holdText(['a'], first);
    holdText(['a'], second);
    letGo();
    void editOpenText('a', (t) => `${t}!`);
    expect(second.write).toHaveBeenCalledWith('second!');
  });
});

describe('notes opened from the folders', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.resetModules();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  const saved = () => JSON.parse(store.get('cabinet.notes.withFolders') ?? '[]') as string[];

  test('keep them until they are put away or their tab closes', async () => {
    const { keepWithFolders, withFolders } = await import('../src/notes/with-folders.ts');
    withFolders('a', true);
    withFolders('b', true);
    withFolders('c', true);
    withFolders('b', false);
    expect(saved()).toEqual(['a', 'c']);
    keepWithFolders((id) => id === 'c');
    expect(saved()).toEqual(['c']);
  });

  test('a damaged list is an empty one', async () => {
    store.set('cabinet.notes.withFolders', '{"no":');
    const { withFolders } = await import('../src/notes/with-folders.ts');
    withFolders('a', true);
    expect(saved()).toEqual(['a']);
  });
});

describe('the small drawing of connections', () => {
  const names = ['Listening room', 'How rooms sound', 'Mina Okafor', 'A very long name for a very small drawing', 'Tea'];
  const many = Array.from({ length: 60 }, (_, i) => item(`n${i}`, { title: `${names[i % names.length]} ${i}` }));
  const edges = [
    ...many.slice(1, 25).map((n) => ({ source: 'n0', target: n.id })),
    ...many.slice(25).map((n, i) => ({ source: `n${1 + (i % 24)}`, target: n.id })),
    { source: 'n0', target: 'n0' },
    { source: 'n1', target: 'n0' },
  ];

  test('takes the most connected ones, each line once', () => {
    const { picked, lines, all } = choose({ center: 'n0', nodes: many, edges });
    expect(picked[0]).toMatchObject({ item: { id: 'n0' }, step: 0 });
    expect(picked.filter((p) => p.step === 1)).toHaveLength(10);
    expect(picked.filter((p) => p.step === 2).length).toBeLessThanOrEqual(12);
    expect(all).toBe(24);
    expect(new Set(lines.map((l) => [...l].sort().join(' '))).size).toBe(lines.length);
    expect(lines.every(([a, b]) => a !== b)).toBe(true);
  });

  test('a page without links is just itself, and one that is gone is nothing', () => {
    expect(choose({ center: 'n0', nodes: [many[0]], edges: [] })).toMatchObject({ picked: [{ step: 0 }], all: 0 });
    expect(choose({ center: 'x', nodes: many, edges })).toEqual({ picked: [], lines: [], all: 0 });
  });

  test.each([1, 2, 3, 4, 5, 6, 8, 12, 30, 59])('with %i around it, every name stays inside and readable', (n) => {
    const nodes = many.slice(0, n + 1);
    const ids = new Set(nodes.map((x) => x.id));
    const { picked, lines } = choose({ center: 'n0', nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) });
    const spots = place(picked, lines, (i) => i.title);
    const boxes = spots.map((s) => {
      const r = room(s.item.title, s.step);
      return { name: s.item.title, left: s.x - r.side, right: s.x + r.side, top: s.y - r.up, bottom: s.y + r.down };
    });
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(-0.5);
      expect(b.right).toBeLessThanOrEqual(SIZE.width + 0.5);
      expect(b.top).toBeGreaterThanOrEqual(-0.5);
      expect(b.bottom).toBeLessThanOrEqual(SIZE.height + 0.5);
    }
    const over = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4).map((b) => `${a.name} and ${b.name}`));
    expect(over).toEqual([]);
  });

  test('long names are cut, shorter the further away', () => {
    expect(cut('A very long name for a very small drawing', 1)).toBe('A very long name…');
    expect(cut('Tea', 2)).toBe('Tea');
  });
});
