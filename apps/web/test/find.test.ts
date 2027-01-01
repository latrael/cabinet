import { describe, expect, it, vi } from 'vitest';
import type { CanvasSummary } from '@cabinet/core/canvas';
import { parseFind } from '@cabinet/core/find';
import { DEFAULT_KINDS as KINDS } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import type { FindResult } from '../src/lib/base.ts';
import { answer, dayMeant, makeMeant, type AnswerFrom, type Row } from '../src/find/rows.ts';
import { suggest } from '../src/find/suggest.ts';
import { complete, dropLast, NOTHING, readTyped, settle, typedText, writeTyped, type Typed } from '../src/find/typed.ts';

// Sanitising needs a browser.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const NOW = '2026-12-31';
const type = (text: string, from: Typed = NOTHING) => settle({ ...from, text }, KINDS, NOW);

describe('the field', () => {
  it('takes a filter out of the text once it is finished', () => {
    expect(type('lamp #mak')).toEqual({ kind: null, filters: [], text: 'lamp #mak' });
    expect(type('lamp #making ')).toEqual({ kind: null, filters: ['#making'], text: 'lamp ' });
    expect(type('status:parked oven')).toMatchObject({ filters: ['status:parked'], text: 'oven' });
  });

  it('makes one kind the chosen chip, and keeps two as filters', () => {
    const idea = type('kind:idea ');
    expect(idea).toEqual({ kind: 'idea', filters: [], text: '' });
    const two = type('kind:project ', idea);
    expect(two).toEqual({ kind: null, filters: ['kind:idea', 'kind:project'], text: '' });
    expect(type('-kind:idea ')).toMatchObject({ kind: null, filters: ['-kind:idea'] });
  });

  it('reads back what it wrote', () => {
    for (const input of ['kind:idea #baking status:growing oven', 'kind:idea kind:class lamp', '"warm light" -vinyl', 'people:mina-okafor made:dec-23']) {
      const t = readTyped(input, KINDS, NOW);
      expect(readTyped(writeTyped(t), KINDS, NOW)).toEqual(t);
    }
    expect(writeTyped(readTyped('lamp kind:idea #baking', KINDS, NOW))).toBe('kind:idea #baking lamp');
    // The chip goes on its own, so the other kinds can still say how much they have.
    expect(typedText(readTyped('lamp kind:idea #baking', KINDS, NOW))).toBe('#baking lamp');
  });

  it('gives up the last filter, then the kind', () => {
    const t = readTyped('kind:idea #baking no:tasks', KINDS, NOW);
    expect(writeTyped(dropLast(t))).toBe('kind:idea #baking');
    expect(dropLast(dropLast(dropLast(t)))).toEqual(NOTHING);
  });
});

describe('finishing a filter', () => {
  const tags = [
    { tag: 'making', count: 5 },
    { tag: 'baking', count: 3 },
    { tag: 'bread-making', count: 1 },
  ];
  const offers = (text: string) => suggest(parseFind(text, KINDS, NOW), { kinds: KINDS, tags }).map((s) => s.insert);

  it('offers what there is, what starts that way first', () => {
    expect(offers('lamp #mak')).toEqual(['#making', '#bread-making']);
    expect(offers('status:pa')).toEqual(['status:parked']);
    expect(offers('kind:pro')).toEqual(['kind:project']);
    expect(offers('made:this')).toEqual(['made:this-week', 'made:this-month', 'made:this-year']);
    expect(offers('has:ta')).toEqual(['has:tasks', 'has:tags', 'has:last_talked']);
  });

  it('is quiet when it is finished already, or nothing is', () => {
    expect(offers('#making')).toEqual([]);
    expect(offers('lamp')).toEqual([]);
  });

  it('offers people by name', () => {
    const items = [{ id: '1', slug: 'mina-okafor', title: 'Mina Okafor' }] as ItemSummary[];
    expect(suggest(parseFind('people:ok', KINDS, NOW), { kinds: KINDS, tags, items })).toMatchObject([{ insert: 'people:mina-okafor', label: 'Mina Okafor' }]);
  });

  it('puts it where the half-typed one was', () => {
    const t = type('lamp status:pa');
    expect(complete(t, parseFind(t.text, KINDS, NOW), 'status:parked', KINDS, NOW)).toEqual({ kind: null, filters: ['status:parked'], text: 'lamp ' });
  });
});

describe('what the answer looks like', () => {
  const item = (title: string, over: Partial<ItemSummary> = {}): ItemSummary => ({ id: title, slug: title.toLowerCase(), path: `notes/${title}.md`, type: 'note', title, status: 'library', created: '2026-12-01T00:00:00Z', updated: '2026-12-01T00:00:00Z', tags: [], collections: [], ...over });
  const canvas = (name: string): CanvasSummary => ({ slug: name.toLowerCase(), name, path: '', updated: '2026-12-01T00:00:00Z', nodeCount: 3, edgeCount: 0, preview: { bounds: null, nodes: [], edges: [] } as never });
  const row = (title: string, over: Partial<Row> = {}): Row => ({ key: title, title, face: { icon: 'circle', color: 'gray' }, score: 0, ...over });
  const make = (text: string) => ({ first: [], last: text ? [row(`New note “${text}”`, { makes: true })] : [] });
  const ask = (text: string, hits: Array<[ItemSummary, number]>, over: Partial<FindResult> = {}, more: Partial<AnswerFrom> = {}) => {
    const query = parseFind(text, KINDS, NOW);
    const data: FindResult = { query, hits: hits.map(([i, score]) => ({ item: i, score, field: 'title', snippet: '' })), counts: {}, tasks: [], folders: [], marks: query.words, ...over };
    return answer({ data, canvases: [canvas('Lamp plans'), canvas('Main')], kinds: KINDS, now: NOW, places: [row('Tasks', { ref: 'tasks' })], deeds: [row('Switch to dark', { score: 1 }), row('New canvas', { makes: true })], make, ...more }).map((g) => [g.id, ...g.rows.map((r) => r.title)]);
  };

  it('puts canvases, kinds, places and things to do in with the items, best first', () => {
    expect(ask('lamp', [[item('Lamp oil'), 91], [item('The brass lamp'), 71]])).toEqual([['best', 'Lamp oil', 'Lamp plans', 'The brass lamp'], ['make', 'New note “lamp”']]);
    expect(ask('tasks', [[item('Tasks for spring'), 90]])[0]).toEqual(['best', 'Tasks', 'Tasks for spring']);
    expect(ask('ideas', [])[0]).toEqual(['best', 'Ideas']);
    expect(ask('dark', [])[0]).toEqual(['best', 'Switch to dark']);
  });

  it('only gives items when one is being picked', () => {
    expect(ask('lamp', [[item('Lamp oil'), 91]], {}, { only: true })).toEqual([['best', 'Lamp oil'], ['make', 'New note “lamp”']]);
  });

  it('offers a new one before something that only has some of the words, when one is being picked', () => {
    const picking = { only: true, picks: true };
    expect(ask('ines duarte', [[item('Duarte street'), 20]], { instead: 'some' }, picking)).toEqual([['make', 'New note “ines duarte”'], ['near', 'Duarte street']]);
    expect(ask('mnia', [[item('Mina'), 90]], { instead: 'like' }, picking)).toEqual([['near', 'Mina'], ['make', 'New note “mnia”']]);
  });

  it('finds the day, and its note once', () => {
    expect(ask('dec 24', [])[0]).toEqual(['best', 'December 24']);
    expect(ask('dec 24', [[item('December 24, 2026', { kind: 'day', slug: '2026-12-24' }), 80]])[0]).toEqual(['best', 'December 24, 2026']);
  });

  it('says so when these are for other words, but not of what is exactly right', () => {
    expect(ask('switch dark', [[item('Darkroom'), 20]], { instead: 'some' })).toEqual([['best', 'Switch to dark'], ['near', 'Darkroom'], ['make', 'New note “switch dark”']]);
  });

  it('starts with what was open last and a few things to do', () => {
    expect(ask('', [[item('A'), 0], [item('B'), 0]], { opened: 1 })).toEqual([['last', 'A'], ['do', 'Switch to dark']]);
  });

  it('leaves out what has no filters to pass', () => {
    expect(ask('lamp #making', [[item('Lamp oil'), 91]])).toEqual([['best', 'Lamp oil']]);
    expect(ask('', [], { kind: 'canvas' })[0]).toEqual(['best', 'Lamp plans', 'Main']);
  });

  it('puts what is close in meaning last, and never twice', () => {
    const hit = (i: ItemSummary) => ({ item: i, score: 1, field: 'semantic' as const, snippet: '' });
    expect(ask('lamp oil', [[item('Lamp oil'), 100]], {}, { close: [hit(item('Lamp oil')), hit(item('Warm light'))] }).slice(0, 2)).toEqual([['best', 'Lamp oil'], ['close', 'Warm light']]);
  });

  it('makes groups by kind on the page when there are no words', () => {
    expect(ask('#making', [[item('Lantern', { kind: 'project' }), 0], [item('Glue'), 0], [item('Bench', { kind: 'project' }), 0]], {}, { byKind: true })).toEqual([['project', 'Lantern', 'Bench'], ['note', 'Glue']]);
  });
});

it('knows which day is meant', () => {
  expect(dayMeant('yesterday', NOW)).toEqual({ day: '2026-12-30', sure: true });
  expect(dayMeant('yest', NOW)).toEqual({ day: '2026-12-30', sure: false });
  expect(dayMeant('2026-12-24', NOW)).toEqual({ day: '2026-12-24', sure: true });
  expect(dayMeant('december', NOW)).toBeNull();
  expect(dayMeant('lamp', NOW)).toBeNull();
});

it('knows what should be made', () => {
  expect(makeMeant('new idea garden sensors', KINDS)).toEqual({ kind: 'idea', title: 'garden sensors' });
  expect(makeMeant('add a task: call Theo', KINDS)).toEqual({ kind: 'task', title: 'call Theo' });
  expect(makeMeant('new ideas for spring', KINDS)).toBeNull();
  expect(makeMeant('new idea', KINDS)).toBeNull();
});
