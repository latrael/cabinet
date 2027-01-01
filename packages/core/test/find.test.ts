import { describe, expect, it } from 'vitest';
import { contextOf, DEFAULT_KINDS, findMarks, likelyWords, matchesFind, oneLetterOff, parseFind, parseWhen, plainLine, plainWords, sayFind, tellingWords, titleScore, writeFilter, type FindWorld, type ItemSummary } from '../src/index.ts';

const TODAY = '2026-12-31';
const q = (s: string) => parseFind(s, DEFAULT_KINDS, TODAY);
/** The filters as `key=value`, with a `!` in front of what it must not be. */
const filters = (s: string) => q(s).filters.map((f) => `${f.not ? '!' : ''}${f.key}=${f.value}`);

describe('reading what was typed', () => {
  it('reads filters and keeps the rest as words', () => {
    expect(q('warm lamp status:parked #making kind:projects')).toMatchObject({ text: 'warm lamp', words: ['warm', 'lamp'] });
    expect(filters('warm lamp status:parked #making kind:projects')).toEqual(['stage=Parked', 'tag=making', 'kind=project']);
    expect(filters('status:"up next"')).toEqual(['stage=Up next']);
    expect(filters('status:up-next is:archived')).toEqual(['stage=Up next', 'status=archived']);
    expect(q('made:dec-23').filters[0].days).toEqual(['2026-12-23', '2026-12-23']);
    expect(filters('next:"call Theo" people:mina')).toEqual(['next=call Theo', 'people=mina']);
  });

  it('leaves alone what only looks like a filter', () => {
    expect(q('note: to self')).toMatchObject({ text: 'note: to self', filters: [] });
    expect(q('https://a.example/b 10:30')).toMatchObject({ text: 'https://a.example/b 10:30', filters: [] });
    expect(q('wi-fi - & café')).toMatchObject({ words: ['wi-fi', 'café'], without: [] });
  });

  it('takes other ways to say the same', () => {
    expect(filters('type:video is:idea tag:making has:cover')).toEqual(['type=video', 'kind=idea', 'tag=making', 'has=picture']);
    expect(filters('status: parked and more')).toEqual(['stage=Parked']);
    expect(filters('is:pinned is:parked')).toEqual(['is=pinned', 'stage=Parked']);
    expect(filters('kind:tasks kind:canvas')).toEqual(['kind=task', 'kind=canvas']);
  });

  it('leaves things out', () => {
    expect(q('lamp -vinyl -"flea market"')).toMatchObject({ text: 'lamp', without: ['vinyl', 'flea market'] });
    expect(filters('-#vinyl -status:done no:tags -has:tasks')).toEqual(['!tag=vinyl', '!stage=Done', '!has=tags', '!has=tasks']);
  });

  it('waits for a filter that is half typed, and takes the only one it can be', () => {
    for (const s of ['lamp status:', 'lamp kind:p', 'lamp made:de', 'lamp #']) expect(q(s)).toMatchObject({ text: 'lamp', filters: [] });
    expect(q('lamp status:pa').typing).toEqual({ key: 'status', value: 'pa', at: [5, 14] });
    expect(filters('status:par')).toEqual(['stage=Parked']);
    expect(filters('status:read')).toEqual(['stage=Read']);
    // Not at the end any more: there is no waiting for the rest.
    expect(q('status:parked lamp').typing).toBeUndefined();
    expect(filters('kind:pro lamp')).toEqual(['kind=project']);
  });

  it('writes filters that read back the same', () => {
    for (const [key, value] of [['stage', 'In progress'], ['next', 'Call “Theo”, then bake'], ['tag', 'to-buy']]) {
      expect(plainWords(q(writeFilter(key, value) + ' ').filters[0].value)).toBe(plainWords(value));
    }
    expect(writeFilter('stage', 'Up next')).toBe('status:up-next');
  });
});

describe('dates the way people say them', () => {
  it('knows days, months, weeks and stretches', () => {
    const w = (s: string) => parseWhen(s, '2026-01-10');
    expect(w('december')).toEqual(['2025-12-01', '2025-12-31']);
    expect(w('feb-2026')).toEqual(['2026-02-01', '2026-02-28']);
    expect(w('2026-02')).toEqual(['2026-02-01', '2026-02-28']);
    expect(w('last-month')).toEqual(['2025-12-01', '2025-12-31']);
    expect(w('24 dec')).toEqual(['2025-12-24', '2025-12-24']);
    expect(w('dec 24th')).toEqual(['2025-12-24', '2025-12-24']);
    expect(w('friday')).toEqual(['2026-01-09', '2026-01-09']);
    expect(w('dec-1..dec-7')).toEqual(['2025-12-01', '2025-12-07']);
    expect(w('2025..')![0]).toBe('2025-01-01');
    for (const s of ['someday', 'feb-30', '..', '2026-13-01', 'mars']) expect(w(s)).toBeNull();
  });
});

describe('what passes', () => {
  const item = (more: Partial<ItemSummary>): ItemSummary => ({ id: '1', path: 'notes/Workshop/a.md', slug: 'a', type: 'note', title: 'A', status: 'library', created: '2026-12-23T09:00:00Z', updated: '2026-12-30T09:00:00Z', tags: [], collections: [], ...more });
  const shed = item({ kind: 'project', tags: ['garden', 'making'], fields: { stage: 'Parked', people: ['[[mina-okafor]]'], next: 'Find a hinge' }, tasks: { open: 1, done: 0 } });
  const ok = (i: ItemSummary, s: string, world: FindWorld = { tz: 'UTC' }) => matchesFind(i, q(s), DEFAULT_KINDS, world);

  it('needs all tags, and any of the kinds or the stages', () => {
    expect(ok(shed, '#garden #making kind:idea kind:project')).toBe(true);
    expect(ok(shed, '#garden #vinyl')).toBe(false);
    expect(ok(shed, 'status:active status:parked')).toBe(true);
    expect(ok(shed, 'status:active')).toBe(false);
    expect(ok(shed, '-status:parked')).toBe(false);
  });
  it('looks inside fields, links and folders', () => {
    expect(ok(shed, 'people:mina')).toBe(true);
    expect(ok(shed, 'people:okafor next:hinge in:workshop has:tasks has:people no:picture')).toBe(true);
    expect(ok(shed, 'people:kafor')).toBe(false);
    expect(ok(item({ kind: 'person', fields: { last_talked: '2026-12-26' } }), 'last_talked:dec-20..')).toBe(true);
  });
  it('knows days in the owner’s time zone', () => {
    const late = item({ created: '2026-12-24T03:00:00Z' });
    expect(ok(late, 'made:dec-23', { tz: 'America/Los_Angeles' })).toBe(true);
    expect(ok(late, 'made:dec-23', { tz: 'UTC' })).toBe(false);
  });
  it('asks for archived things by name, and for a tag nobody uses by its start', () => {
    const old = item({ status: 'archived', tags: ['garden'] });
    expect(ok(old, '#garden')).toBe(false);
    expect(ok(old, '#garden is:archived')).toBe(true);
    const tags = new Set(['garden', 'gardens']);
    expect(ok(shed, '#gar', { tags })).toBe(true);
    expect(ok(shed, '#gardens', { tags })).toBe(false);
  });
  it('knows what is pinned', () => {
    expect(ok(shed, 'is:pinned', { pinned: new Set(['1']) })).toBe(true);
    expect(ok(shed, 'is:pinned', { pinned: new Set() })).toBe(false);
  });
});

describe('how well a title answers', () => {
  const score = (title: string, words: string) => titleScore(plainWords(title), tellingWords(words.split(' ')));
  it('puts the same title first, then ones that start with it, then ones that have it', () => {
    const order = ['Paper lamp', 'Paper lamp parts', 'Paper for a lamp', 'The paper lamp', 'A lamp of paper', 'Lampshade wallpaper', 'Bread'].map((t) => score(t, 'paper lamp'));
    expect(order).toEqual([...order].sort((a, b) => b - a));
    expect(order.at(-1)).toBe(0);
    expect(new Set(order).size).toBe(order.length);
  });
  it('forgets small words unless there are no others, and accents', () => {
    expect(tellingWords(['how', 'to', 'bake'])).toEqual(['bake']);
    expect(tellingWords(['the', 'who'])).toEqual(['the', 'who']);
    expect(score('Café notes', 'cafe')).toBe(90);
  });
  it('knows a word with one letter wrong', () => {
    for (const w of ['lanten', 'lanterrn', 'lantarn', 'latnern']) expect(oneLetterOff(w, 'lantern')).toBe(true);
    for (const w of ['lantern', 'lanen', 'lentarn']) expect(oneLetterOff(w, 'lantern')).toBe(false);
    const known = new Map([['lantern', 2], ['lanterns', 9], ['bread', 4]]);
    expect(likelyWords('lanten', known)).toEqual(['lantern']);
    expect(likelyWords('latne', known, true)).toEqual(['lanterns', 'lantern']);
    expect(likelyWords('bed', known)).toEqual([]);
  });
});

describe('showing where it is', () => {
  const marked = (text: string, words: string[], inside = false) => findMarks(text, words, inside).map(([a, b]) => text.slice(a, b));
  it('marks the start of words and other forms of them', () => {
    expect(marked('Lamps, a lamplight and lamp-black', ['lamp'])).toEqual(['Lamp', 'lamp', 'lamp']);
    expect(marked('He baked it while baking', ['baking'])).toEqual(['baked', 'baking']);
    expect(marked('a street and a string', ['string'])).toEqual(['string']);
    expect(marked('Café au lait', ['cafe'])).toEqual(['Café']);
    expect(marked('Turntable', ['table'])).toEqual([]);
    expect(marked('Turntable', ['table'], true)).toEqual(['table']);
  });
  it('reads a note without its marks', () => {
    const note = '> [!green|half] Build order\n> - [x] Draw it\n> - [ ] Glue the ribs due:2027-01-04\n\nAbout [[bulb-colour]], [[bulb-colour|the bulb]] and [[nowhere]].';
    expect(plainLine(note, (slug) => (slug === 'bulb-colour' ? 'Bulb colour' : undefined))).toBe('Build order Draw it Glue the ribs About Bulb colour, the bulb and nowhere.');
  });
  it('takes the line where most of the words are', () => {
    const text = `A lamp stands here. ${'Nothing to see. '.repeat(20)}Here the lamp is made of paper, at last. ${'And on. '.repeat(40)}`;
    const line = contextOf(text, ['lamp', 'paper']);
    expect(line).toContain('lamp is made of paper');
    expect(line.startsWith('…') && line.endsWith('…')).toBe(true);
    expect(contextOf('Short and plain', ['nothing'])).toBe('Short and plain');
  });
});

describe('a search in words', () => {
  it('says what it is when that reads well', () => {
    expect(sayFind(q('kind:idea status:parked'))).toBe('Ideas that are parked');
    expect(sayFind(q('#baking'))).toBe('Everything tagged baking');
    expect(sayFind(q('kind:idea kind:project #baking made:this-week'))).toBe('Ideas and projects tagged baking, made this week');
    expect(sayFind(q('made:december no:tags lamp'))).toBe('Everything made in December, without tags, with “lamp”');
    expect(sayFind(q('changed:dec-23 type:video'))).toBe('Videos changed on December 23');
    expect(sayFind(q('status:active status:parked kind:project'))).toBe('Projects that are active or parked');
  });
  it('is what was typed otherwise', () => {
    expect(sayFind(q('warm light'))).toBe('warm light');
    expect(sayFind(q('people:mina lamp'))).toBe('people:mina lamp');
  });
});
