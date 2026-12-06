import { afterEach, describe, expect, test } from 'vitest';
import { Library } from '../src/library.ts';
import { checklistProgress, itemThumb, nextStep, parseProject, projectDigest, projectPreview } from '../src/project.ts';
import type { ItemSummary } from '../src/types.ts';
import { tempSample } from './helpers.ts';

const summary = (slug: string, extra: Partial<ItemSummary> = {}): ItemSummary => ({
  id: 'id-' + slug,
  path: `sources/${slug}.md`,
  slug,
  type: 'article',
  title: slug.replace(/-/g, ' '),
  status: 'library',
  created: '2026-01-01T00:00:00Z',
  updated: '2026-01-01T00:00:00Z',
  tags: [],
  collections: [],
  ...extra,
});

const resolver = (items: ItemSummary[]) => {
  const bySlug = new Map(items.map((i) => [i.slug.toLowerCase(), i]));
  return (target: string) => bySlug.get(target.trim().toLowerCase());
};

const BODY = `Intro.

## Material
### Lighting
- [[warm-room]]: the low warm light
- [[lamp-photo]]
### To buy
- [[floor-lamp]]: check sizes first

## Questions
- How much dampening is enough?

## Checklist
- [x] Pick the corner
- [ ] Measure the corner
- [ ] Order the lamp
`;

describe('project digest', () => {
  test('flattens material, counts the checklist, picks the first question as next step', () => {
    const d = projectDigest(BODY);
    expect(d.entries.map((e) => [e.section, e.target, e.context])).toEqual([
      ['Lighting', 'warm-room', 'the low warm light'],
      ['Lighting', 'lamp-photo', undefined],
      ['To buy', 'floor-lamp', 'check sizes first'],
    ]);
    expect(d.checklist).toEqual({ done: 1, total: 3 });
    expect(d.nextStep).toEqual({ kind: 'question', text: 'How much dampening is enough?' });
  });

  test('next step falls back to the first unchecked checklist item, then null', () => {
    expect(nextStep({ questions: [], checklist: [{ done: true, text: 'a' }, { done: false, text: 'b' }] })).toEqual({ kind: 'checklist', text: 'b' });
    expect(nextStep({ questions: [], checklist: [{ done: true, text: 'a' }] })).toBeNull();
    expect(nextStep({ questions: [], checklist: [] })).toBeNull();
    // blank items are never a next step
    expect(nextStep({ questions: ['  '], checklist: [{ done: false, text: '' }, { done: false, text: 'real' }] })).toEqual({ kind: 'checklist', text: 'real' });
  });

  test('a project with no sections at all', () => {
    expect(projectDigest('')).toEqual({ entries: [], checklist: { done: 0, total: 0 }, nextStep: null });
    expect(projectDigest('Just some notes about the idea.\n')).toEqual({ entries: [], checklist: { done: 0, total: 0 }, nextStep: null });
  });

  test('empty sections', () => {
    const d = projectDigest('## Material\n\n## Questions\n\n## Checklist\n');
    expect(d).toEqual({ entries: [], checklist: { done: 0, total: 0 }, nextStep: null });
  });

  test('hand-edited markdown: other bullets, case, indentation, aliases, stray text, CRLF', () => {
    const body = [
      '## material',
      'Some loose text the user typed.',
      '* [[Warm-Room|The warm room]]:   why it matters  ',
      '+ [[lamp-photo]]',
      '  - [[nested-thing]]: indented',
      '- not a link',
      '- [[a]] and [[b]] on one line',
      '### ',
      '- [[after-blank-heading]]',
      '## QUESTIONS',
      '- [ ] looks like a task, not a question',
      '-    ',
      '* Is it worth it?',
      '## Checklist',
      '* [X] Upper-case done',
      '  + [x] nested done',
      '- [ ] ',
      '- [ ] Open step',
      '- plain bullet is not a task',
      '- [] malformed box',
      '',
    ].join('\r\n');
    const d = projectDigest(body);
    expect(d.entries.map((e) => ({ target: e.target, alias: e.alias, context: e.context, section: e.section }))).toEqual([
      { target: 'Warm-Room', alias: 'The warm room', context: 'why it matters', section: '' },
      { target: 'lamp-photo', alias: undefined, context: undefined, section: '' },
      { target: 'nested-thing', alias: undefined, context: 'indented', section: '' },
      { target: 'after-blank-heading', alias: undefined, context: undefined, section: '' },
    ]);
    expect(d.checklist).toEqual({ done: 2, total: 4 });
    expect(d.nextStep).toEqual({ kind: 'question', text: 'Is it worth it?' });
  });

  test('a Material heading inside a code fence is ignored', () => {
    const d = projectDigest('```\n## Material\n- [[nope]]\n```\n\n## Checklist\n- [ ] Start\n');
    expect(d.entries).toEqual([]);
    expect(d.nextStep).toEqual({ kind: 'checklist', text: 'Start' });
  });

  test('checklist progress matches the parsed model', () => {
    expect(checklistProgress(parseProject(BODY).checklist)).toEqual({ done: 1, total: 3 });
  });
});

describe('project preview', () => {
  const items = [
    summary('warm-room', { why: 'saved why', excerpt: 'An essay on rooms.', cover: 'attachments/a.png' }),
    summary('lamp-photo', { type: 'image', attachment: 'attachments/lamp.png', why: 'lamp why' }),
    summary('floor-lamp', { type: 'link', excerpt: 'Shop page' }),
  ];

  test('first two resolved entries, with why, excerpt and cover', () => {
    const p = projectPreview(BODY, resolver(items));
    expect(p.itemCount).toBe(3);
    expect(p.checklist).toEqual({ done: 1, total: 3 });
    expect(p.nextStep).toEqual({ kind: 'question', text: 'How much dampening is enough?' });
    expect(p.entries).toEqual([
      { id: 'id-warm-room', slug: 'warm-room', title: 'warm room', type: 'article', section: 'Lighting', why: 'the low warm light', excerpt: 'An essay on rooms.', cover: 'attachments/a.png' },
      // no project context: falls back to the item's saved why; image attachment becomes the cover
      { id: 'id-lamp-photo', slug: 'lamp-photo', title: 'lamp photo', type: 'image', section: 'Lighting', why: 'lamp why', excerpt: undefined, cover: 'attachments/lamp.png' },
    ]);
  });

  test('limit, missing targets and duplicates', () => {
    const body = '## Material\n- [[gone]]\n- [[floor-lamp]]\n- [[FLOOR-LAMP]]: again\n- [[warm-room]]\n';
    const p = projectPreview(body, resolver(items), { limit: 3 });
    expect(p.itemCount).toBe(4);
    expect(p.entries.map((e) => e.slug)).toEqual(['floor-lamp', 'warm-room']);
    expect(p.entries[0].cover).toBeUndefined();
    expect(projectPreview(body, resolver(items), { limit: 1 }).entries.map((e) => e.slug)).toEqual(['floor-lamp']);
  });

  test('a project with no material', () => {
    expect(projectPreview('## Checklist\n- [ ] First step\n', resolver(items))).toEqual({
      entries: [],
      itemCount: 0,
      checklist: { done: 0, total: 1 },
      nextStep: { kind: 'checklist', text: 'First step' },
    });
  });

  test('item thumbs: cover first, then image or PDF attachment only', () => {
    expect(itemThumb({ type: 'article', cover: 'c.png' })).toBe('c.png');
    expect(itemThumb({ type: 'pdf', attachment: 'attachments/x.pdf' })).toBe('attachments/x.pdf');
    expect(itemThumb({ type: 'audio', attachment: 'attachments/x.mp3' })).toBeUndefined();
    expect(itemThumb({ type: 'note' })).toBeUndefined();
  });
});

describe('index project previews', () => {
  let cleanup: (() => void)[] = [];
  afterEach(() => {
    for (const c of cleanup.reverse()) c();
    cleanup = [];
  });

  test('builds previews for the sample projects from the index', async () => {
    const t = tempSample();
    const lib = await Library.open(t.dir, { git: false });
    cleanup.push(t.cleanup, () => lib.close());
    const projects = lib.index.list({ type: 'project' }).items;
    const previews = lib.index.projectPreviews([...projects.map((p) => p.id), 'not-a-project-id']);
    expect(previews.size).toBe(3);
    const corner = previews.get(lib.find('reading-corner')!.id)!;
    expect(corner.itemCount).toBe(6);
    expect(corner.checklist).toEqual({ done: 1, total: 3 });
    expect(corner.nextStep).toEqual({ kind: 'question', text: 'How much sound dampening does a reading corner need?' });
    expect(corner.entries.map((e) => [e.slug, e.section, e.why])).toEqual([
      ['japanese-listening-rooms', 'Inspiration', 'the low warm light is the feeling I want'],
      ['what-makes-a-room-calm', 'Inspiration', undefined],
    ]);
    expect(corner.entries[0].cover).toBe('attachments/2026/06/01hx-counter.png');
    const sourdough = previews.get(lib.find('sourdough')!.id)!;
    expect(sourdough.nextStep).toEqual({ kind: 'checklist', text: 'Try 80% hydration' });
    // non-project ids are ignored
    expect(lib.index.projectPreviews([lib.find('japanese-listening-rooms')!.id]).size).toBe(0);
    expect(lib.index.projectPreviews([]).size).toBe(0);
  });
});
