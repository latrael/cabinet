import { afterEach, describe, expect, test } from 'vitest';
import { EditorState } from '@codemirror/state';
import { addDays, weekday, weekNumber } from '@cabinet/core/days';
import type { ItemSummary } from '@cabinet/core/types';
import { comingUp } from '../src/days/coming.ts';
import { addMonths, agoName, monthGrid, monthTitle, step, weekOf, weekTitle } from '../src/days/dates.ts';
import { leftLabel, leftOver, putTask, takeTask } from '../src/days/leftover.ts';
import { editsTo, mergeText } from '../src/days/merge.ts';
import type { TaskView } from '../src/lib/base.ts';

describe('weeks and months', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  test('a week starts on Monday, also across two years', () => {
    expect(weekOf('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(weekOf('2026-12-28')).toEqual(weekOf('2027-01-03'));
    expect(weekNumber('2026-12-31')).toBe(53);
    expect(weekNumber('2027-01-03')).toBe(53);
    expect(weekNumber('2027-01-04')).toBe(1);
  });

  test('what a week is called', () => {
    expect(weekTitle('2026-12-09')).toBe('December 7 to 13, 2026');
    expect(weekTitle('2026-12-01')).toBe('November 30 to December 6, 2026');
    expect(weekTitle('2027-01-01')).toBe('December 28, 2026 to January 3, 2027');
  });

  test('a month in whole weeks', () => {
    const december = monthGrid('2026-12-31');
    expect(december).toHaveLength(35);
    expect([december[0], december.at(-1)]).toEqual(['2026-11-30', '2027-01-03']);
    // A February that starts on a Monday fits in four weeks, and the small month still has six.
    expect(monthGrid('2027-02-10')).toHaveLength(28);
    expect(monthGrid('2027-02-10', 6)).toHaveLength(42);
    expect(monthGrid('2026-08-01')).toHaveLength(42);
    expect(monthTitle('2026-12-31')).toBe('December 2026');
  });

  test('a month on keeps the day, or takes the last one there is', () => {
    expect(addMonths('2026-12-31', 1)).toBe('2027-01-31');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
    expect(addMonths('2026-03-31', -13)).toBe('2025-02-28');
    expect(step('2027-01-31', 'month', -1)).toBe('2026-12-31');
    expect(step('2026-12-31', 'week', 1)).toBe('2027-01-07');
    expect(step('2026-12-31', 'day', 1)).toBe('2027-01-01');
  });

  test.each(['America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe', 'Pacific/Apia'])('the nights the clocks change neither lose nor repeat a day in %s', (tz) => {
    process.env.TZ = tz;
    for (let month = '2026-01-01'; month < '2028-01-01'; month = addMonths(month, 1)) {
      const days = monthGrid(month);
      expect(days.length % 7).toBe(0);
      expect(weekday(days[0])).toBe(0);
      days.forEach((d, i) => i && expect(d).toBe(addDays(days[i - 1], 1)));
      expect(days.filter((d) => d.startsWith(month.slice(0, 7)))).toHaveLength(Number(addDays(addMonths(month, 1), -1).slice(8)));
    }
  });

  test('a day gone by, in words', () => {
    expect(agoName('2026-12-31', '2027-01-01')).toBe('yesterday');
    expect(agoName('2026-12-29', '2027-01-01')).toBe('Tuesday');
    expect(agoName('2026-12-25', '2027-01-01')).toBe('Dec 25');
  });
});

describe('two edits of one note', () => {
  test('an edit on one side only is taken as it is', () => {
    expect(mergeText('a\n', 'a\nb', 'a\n')).toBe('a\nb');
    expect(mergeText('a\n', 'a', 'a\nb\n')).toBe('a\nb');
    expect(mergeText('a', 'a\nb\n', 'a\nb')).toBe('a\nb\n');
  });

  test('something added below while a line is being typed', () => {
    expect(mergeText('One\nTwo', 'One\nTwo and mo', 'One\nTwo\n\n- [ ] From an agent')).toBe('One\nTwo and mo\n\n- [ ] From an agent');
    expect(mergeText('One\nTwo', 'One more\nTwo', 'Zero\nOne\nTwo\nThree')).toBe('Zero\nOne more\nTwo\nThree');
  });

  test('both added at the end: first what is being typed, then the other', () => {
    expect(mergeText('- [ ] a', '- [ ] a\n- [ ] mine', '- [ ] a\n- [ ] theirs')).toBe('- [ ] a\n- [ ] mine\n- [ ] theirs');
  });

  test('the empty line the cursor is on stays empty', () => {
    expect(mergeText('- [ ] a', '- [ ] a\n', '- [ ] a\n- [ ] theirs')).toBe('- [ ] a\n\n- [ ] theirs');
  });

  test('both started the note', () => {
    expect(mergeText('', 'From this desk', 'From the phone\n')).toBe('From the phone\n\nFrom this desk');
    // A letter that happens to start the other text is not the other text.
    expect(mergeText('', 'C', 'Call Ana')).toBe('Call Ana\n\nC');
  });

  test('a save that arrived without an answer is not somebody else’s edit', () => {
    expect(mergeText('', 'Hello world', 'Hello')).toBe('Hello world');
    expect(mergeText('One\nTwo', 'One\nTwo and more', 'One\nTwo and')).toBe('One\nTwo and more');
  });

  test('the same line changed in two places is kept twice', () => {
    expect(mergeText('One\nTwo\nThree', 'One\nTwo, mine\nThree', 'One\nTwo, theirs\nThree')).toBe('One\nTwo, mine\nTwo, theirs\nThree');
  });

  test('deleted somewhere else: what was typed since is what is left', () => {
    expect(mergeText('One\nTwo', 'One\nTwo\nThree', '')).toBe('Three');
    expect(mergeText('One\nTwo', 'One\nTwo', '')).toBe('');
  });

  test('no line that either side wrote is ever lost', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 3000; round++) {
      const base = Array.from({ length: rnd(7) }, (_, i) => `line ${i}${rnd(3) ? '' : ' again'}`);
      const edit = (who: string) => {
        const lines = [...base];
        for (let i = rnd(4); i > 0; i--) {
          const at = rnd(lines.length + 1);
          if (rnd(3) === 0) lines.splice(at, 1);
          else lines.splice(at, rnd(2), `${who} ${round} ${i}`);
        }
        return lines;
      };
      const [mine, theirs] = [edit('mine'), edit('theirs')];
      const both = mergeText(base.join('\n'), mine.join('\n'), theirs.join('\n')).split('\n');
      for (const l of [...mine, ...theirs]) if (!base.includes(l)) expect(both, `${JSON.stringify({ base, mine, theirs, both })}`).toContain(l);
      for (const l of base) if (mine.includes(l) && theirs.includes(l)) expect(both).toContain(l);
      // And what neither side touched is there once. (Two texts started apart get an empty line between them.)
      expect(both.length).toBeLessThanOrEqual(Math.max(1, mine.length + theirs.length + (base.length ? 0 : 1)));
      // The editor gets from one to the other.
      expect(applied(mine.join('\n'), both.join('\n'))).toBe(both.join('\n'));
    }
  });

  const applied = (was: string, next: string) => EditorState.create({ doc: was }).update({ changes: editsTo(was, next) }).state.doc.toString();

  test('the cursor stays on its line when something comes in around it', () => {
    const was = 'One\nTwo and mo\nThree';
    const at = (next: string, anchor: number) => {
      const { state } = EditorState.create({ doc: was, selection: { anchor } }).update({ changes: editsTo(was, next) });
      return `${state.sliceDoc(0, state.selection.main.head)}|${state.sliceDoc(state.selection.main.head)}`;
    };
    const end = was.indexOf('\nThree');
    expect(at('Zero\nOne\nTwo and mo\n- [ ] theirs\nThree\nFour', end)).toBe('Zero\nOne\nTwo and mo|\n- [ ] theirs\nThree\nFour');
    expect(at('Two and mo\nThree', end)).toBe('Two and mo|\nThree');
    expect(at('Two and mo', end)).toBe('Two and mo|');
    expect(at('One\nTwo and mo\nThree and four', end)).toBe('One\nTwo and mo|\nThree and four');
  });

  test('a very long note is merged quickly', () => {
    const base = Array.from({ length: 6000 }, (_, i) => `line ${i}`);
    const mine = ['top', ...base, 'typed'].join('\n');
    const theirs = [...base.slice(0, 3000), 'theirs', ...base.slice(3000)].join('\n');
    const start = performance.now();
    const both = mergeText(base.join('\n'), mine, theirs);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(both).toBe(['top', ...base.slice(0, 3000), 'theirs', ...base.slice(3000), 'typed'].join('\n'));
  });
});

const note = (slug: string, kind = 'day') => ({ id: `id-${slug}`, slug, kind, type: 'note', title: slug }) as ItemSummary;
const task = (slug: string, text: string, more: Partial<TaskView> = {}): TaskView => ({ itemId: `id-${slug}`, line: 0, text, done: false, item: note(slug), ...more });

describe('left from the last daily notes', () => {
  const now = '2027-01-01';
  test('open ones of the last two weeks, the newest first', () => {
    const tasks = [
      task('2026-12-29', 'Call the framer'),
      task('2026-12-31', 'Buy glue'),
      task('2026-12-31', 'Done already', { done: true }),
      task('2026-12-31', 'For later', { due: '2027-01-09' }),
      task('2026-12-31', 'Was due', { due: '2026-12-31', line: 4 }),
      task('2027-01-01', 'Of today'),
      task('2026-12-01', 'Long ago'),
      { ...task('lantern', 'In a project'), item: note('lantern', 'project') },
    ];
    expect(leftOver(tasks, now).map((t) => t.text)).toEqual(['Buy glue', 'Was due', 'Call the framer']);
  });

  test('says from when', () => {
    expect(leftLabel([task('2026-12-29', 'a'), task('2026-12-29', 'b')], now)).toBe('2 left from Tuesday');
    expect(leftLabel([task('2026-12-31', 'a')], now)).toBe('1 left from yesterday');
    expect(leftLabel([task('2026-12-31', 'a'), task('2026-12-20', 'b')], now)).toBe('2 left since Dec 20');
  });

  test('a task moves with what is under it', () => {
    const body = 'Morning.\n\n- [ ] Call the framer due:2026-12-31\n    - ask about glass\n    - [ ] and the price\n- [x] Sand the ribs\n';
    const taken = takeTask(body, { line: 2, text: 'Call the framer' })!;
    expect(taken.rest).toBe('Morning.\n\n- [x] Sand the ribs\n');
    expect(putTask('Today.\n', taken.lines)).toBe('Today.\n\n- [ ] Call the framer due:2026-12-31\n    - ask about glass\n    - [ ] and the price\n');
    expect(putTask('', taken.lines.slice(0, 1))).toBe('- [ ] Call the framer due:2026-12-31\n');
  });

  test('a task by itself leaves no hole, and $& is only text', () => {
    const taken = takeTask('One.\n\n- [ ] Pay $& and $1\n\nTwo.\n', { line: 9, text: 'Pay $& and $1' })!;
    expect(taken.rest).toBe('One.\n\nTwo.\n');
    expect(putTask('- [ ] first', taken.lines)).toBe('- [ ] first\n- [ ] Pay $& and $1\n');
  });

  test('one that is ticked or gone is not moved', () => {
    expect(takeTask('- [x] Buy glue\n', { line: 0, text: 'Buy glue' })).toBeNull();
    expect(takeTask('Nothing here\n', { line: 0, text: 'Buy glue' })).toBeNull();
  });
});

test('coming up: after today, the soonest first, a month after its days', () => {
  const now = '2026-12-31';
  const due = (d: string, done = false) => task('x', d, { due: d, done });
  const tasks = [due('2027-01'), due('2026-12-31'), due('2026-12-30'), due('2027-01-20'), due('2027-01-02'), due('2027-01-03', true), due('2027-03-01'), due('2026-11')];
  expect(comingUp(tasks, now).map((t) => t.due)).toEqual(['2027-01-02', '2027-01-20', '2027-01']);
  expect(comingUp(tasks, now, { today: true, limit: 2 }).map((t) => t.due)).toEqual(['2026-12-31', '2027-01-02']);
});
