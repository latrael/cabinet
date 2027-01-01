import { describe, expect, test } from 'vitest';
import { cleanKinds, DAY_KIND, DEFAULT_KINDS, groupField, type Kind } from '@cabinet/core/kinds';
import { ITEM_TYPES, type ItemSummary } from '@cabinet/core/types';
import { draftOf, emptyDraft, freeColor, kindFrom, moved, newKey, pluralOf, problemsOf, renamedOptions, renameInHome, renameInSearch, STARTERS, starterDraft, withKind, type Draft } from '../src/kinds/draft.ts';
import { columnsOf, groupsOf, matches, NONE, parseSort, sortItems, sortText, viewOf } from '../src/kinds/list.ts';

const kind = (id: string) => DEFAULT_KINDS.find((k) => k.id === id)!;
const project = kind('project');
const item = (title: string, more: Partial<ItemSummary> = {}): ItemSummary => ({ id: title, slug: title.toLowerCase().replace(/ /g, '-'), type: 'note', title, tags: [], created: '2026-01-01T00:00:00Z', updated: '2026-01-01T00:00:00Z', ...more }) as ItemSummary;
const names = (l: ItemSummary[]) => l.map((i) => i.title);

describe('a list of a kind', () => {
  test('has a group for each stage, for other words in the field and for nothing', () => {
    const groups = groupsOf([item('a', { fields: { stage: 'active' } }), item('b', { fields: { stage: 'On fire' } }), item('c')], groupField(project)!);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([['Active', 1], ['Parked', 0], ['Done', 0], ['On fire', 1], ['No status', 1]]);
    expect(groups.at(-1)!.name).toBe(NONE);
    expect(groupsOf([item('a', { fields: { stage: 'Done' } })], groupField(project)!)).toHaveLength(3);
  });

  test('is filtered by words in any order, and by tags', () => {
    const lamp = item('Paper lantern', { tags: ['lighting'], fields: { people: ['[[mina-okafor]]'] } });
    expect(matches(lamp, '')).toBe(true);
    expect(matches(lamp, 'okafor paper')).toBe(true);
    expect(matches(lamp, 'paper boat')).toBe(false);
    expect(matches(lamp, '#light')).toBe(true);
    expect(matches(lamp, '#paper')).toBe(false);
  });

  test('sorts by the address, with what has no value last both ways', () => {
    expect(parseSort(undefined, project)).toEqual({ key: 'updated', turned: false });
    expect(parseSort('-title', project)).toEqual({ key: 'title', turned: true });
    expect(parseSort('nonsense', project)).toEqual({ key: 'updated', turned: false });
    expect(sortText({ key: 'updated', turned: false }, project)).toBeUndefined();
    expect(sortText({ key: 'title', turned: true }, project)).toBe('-title');

    const trip: Kind = { ...project, fields: [{ id: 'leaving', label: 'Leaving', type: 'date' }, { id: 'nights', label: 'Nights', type: 'number' }] };
    const list = [item('B', { fields: { leaving: '2026-03-01', nights: 9 } }), item('None'), item('A', { fields: { leaving: '2026-08-01', nights: 12 } })];
    expect(names(sortItems(list, trip, { key: 'leaving', turned: false }))).toEqual(['A', 'B', 'None']);
    expect(names(sortItems(list, trip, { key: 'leaving', turned: true }))).toEqual(['B', 'A', 'None']);
    expect(names(sortItems(list, trip, { key: 'nights', turned: false }))).toEqual(['A', 'B', 'None']);
    expect(names(sortItems([item('Part 10'), item('Part 9')], trip, { key: 'title', turned: false }))).toEqual(['Part 9', 'Part 10']);
  });

  test('puts daily notes in the order of their days', () => {
    const days = [item('December 2, 2026', { slug: '2026-12-02' }), item('November 30, 2026', { slug: '2026-11-30' }), item('December 31, 2026', { slug: '2026-12-31' })];
    expect(sortItems(days, kind(DAY_KIND), parseSort(undefined, kind(DAY_KIND))).map((d) => d.slug)).toEqual(['2026-12-31', '2026-12-02', '2026-11-30']);
  });

  test('has a board only when something groups it, and columns only for what is filled in', () => {
    expect(viewOf('board', project)).toBe('board');
    expect(viewOf('board', { ...project, groupBy: undefined })).toBe('cards');
    expect(viewOf('sideways', { ...project, view: 'table' })).toBe('table');
    expect(columnsOf(project, [item('a', { fields: { next: 'Glue it' } })]).map((c) => c.key)).toEqual(['stage', 'next', 'updated']);
  });
});

describe('editing a kind', () => {
  const field = (d: Draft, label: string, type: Draft['fields'][number]['type'], options: string[] = []): Draft => ({ ...d, fields: [...d.fields, { key: newKey(), label, type, options: options.map((name) => ({ key: newKey(), name, color: 'gray' })) }] });

  test('a name is enough', () => {
    const d = { ...emptyDraft(DEFAULT_KINDS), name: 'Recipe' };
    expect(problemsOf(d, DEFAULT_KINDS)).toBeNull();
    const made = kindFrom(d);
    expect(made).toMatchObject({ id: 'recipe', name: 'Recipe', plural: 'Recipes', folder: 'Recipes', fields: [] });
    expect(freeColor([{ ...project, color: 'green' }, { ...project, color: 'purple' }])).toBe('gold');
    expect(withKind(DEFAULT_KINDS, made, 'note').map((k) => k.id).indexOf('recipe')).toBe(DEFAULT_KINDS.findIndex((k) => k.id === 'note'));
  });

  test('every ready-made kind can be saved as it is', () => {
    for (const s of STARTERS) {
      const d = starterDraft(s, DEFAULT_KINDS);
      expect(problemsOf(d, DEFAULT_KINDS)).toBeNull();
      const all = withKind(DEFAULT_KINDS, kindFrom(d), 'note');
      expect(cleanKinds(all, ITEM_TYPES)).toHaveLength(DEFAULT_KINDS.length + 1);
    }
  });

  test('a kind that was only looked at stays as it was', () => {
    for (const k of DEFAULT_KINDS) expect(cleanKinds([kindFrom(draftOf(k), k)], ITEM_TYPES)).toEqual(cleanKinds([k], ITEM_TYPES));
  });

  test('says what is wrong next to where it is', () => {
    const d = { ...emptyDraft(DEFAULT_KINDS), name: 'Recipe' };
    expect(problemsOf({ ...d, name: ' ' }, DEFAULT_KINDS)?.name).toBe('Give it a name');
    expect(problemsOf({ ...d, name: 'project' }, DEFAULT_KINDS)?.name).toMatch(/already/);
    expect(problemsOf({ ...d, name: 'Task' }, DEFAULT_KINDS)?.name).toMatch(/already/);
    expect(problemsOf({ ...d, folder: '../elsewhere' }, DEFAULT_KINDS)?.folder).toBeTruthy();
    const wrong = (x: Draft) => Object.values(problemsOf(x, DEFAULT_KINDS)?.fields ?? {});
    expect(wrong(field(d, '', 'text'))).toEqual(['Give it a name, or remove it']);
    expect(wrong(field(d, 'Title', 'text'))[0]).toMatch(/Cabinet uses/);
    expect(wrong(field(field(d, 'Serves', 'number'), 'serves', 'text'))).toHaveLength(1);
    expect(wrong(field(d, 'How good', 'select'))).toEqual(['Add something to choose from']);
    expect(wrong(field(d, 'How good', 'select', ['Fine', 'fine']))).toEqual(['Two of these are called the same']);
  });

  test('a field keeps its key when it gets another name, and "Status" is kept as the stage', () => {
    const d = draftOf(project);
    d.fields[1].label = 'What is next';
    expect(kindFrom(d, project).fields[1]).toMatchObject({ id: project.fields[1].id, label: 'What is next' });
    expect(kindFrom(field({ ...emptyDraft([]), name: 'Recipe' }, 'Status', 'select', ['To try'])).fields[0].id).toBe('stage');
  });

  test('knows which choices were renamed', () => {
    const d = draftOf(project);
    d.fields[0].options[1].name = 'Resting';
    expect(renamedOptions(d)).toEqual([{ field: 'stage', from: 'Parked', to: 'Resting' }]);
    expect(renamedOptions(draftOf(project))).toEqual([]);
  });

  test('a stage with a new name keeps its blocks on Home and its pinned searches', () => {
    const renames = [{ field: 'stage', from: 'Parked', to: 'On hold' }];
    const block = (kind: string, stage: string) => ({ id: kind + stage, type: 'kind' as const, kind, where: { stage } });
    const [column] = renameInHome('project', renames)([{ width: 1, blocks: [block('project', 'parked'), block('project', 'Active'), block('idea', 'Parked'), { id: 't', type: 'today' }] }]);
    expect(column.blocks.map((b) => b.where?.stage)).toEqual(['On hold', 'Active', 'Parked', undefined]);

    const search = (text: string, kinds = DEFAULT_KINDS) => renameInSearch(text, project, kinds, renames, '2026-03-01');
    expect(search('kind:project status:parked lamp')).toBe('kind:project status:on-hold lamp');
    expect(search('status:parked -status:parked paper')).toBe('status:on-hold -status:on-hold paper');
    expect(search('status:active parked')).toBe('status:active parked');
    expect(search('kind:idea status:parked')).toBe('kind:idea status:parked');
    // Another kind still has one called that.
    const trip: Kind = { ...project, id: 'trip', name: 'Trip', plural: 'Trips' };
    expect(search('status:parked', [...DEFAULT_KINDS, trip])).toBe('status:parked');
    expect(search('kind:project status:parked', [...DEFAULT_KINDS, trip])).toBe('kind:project status:on-hold');
  });

  test('plurals and places', () => {
    expect(['Recipe', 'Class', 'Hobby', 'Day', 'Watch', ''].map(pluralOf)).toEqual(['Recipes', 'Classes', 'Hobbies', 'Days', 'Watches', '']);
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });
});
