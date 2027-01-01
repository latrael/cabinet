import { describe, expect, test } from 'vitest';
import type { TaskView } from '../src/lib/base.ts';
import { groupTasks, look, matchesTask, rowsOf, whenOf, type Visit } from '../src/tasks/groups.ts';
import { dueLabel, isLate, nextWeek, readWhen, takeDue } from '../src/tasks/when.ts';

/** A Thursday. */
const NOW = '2026-12-10';

describe('saying and reading days', () => {
  test('the way you would say it', () => {
    expect(['2026-12-10', '2026-12-11', '2026-12-09', '2026-12-13', '2026-12-17', '2026-12-04', '2027-01-12', '2027-09-01', '2025-12-10', '2026-12', '2027-03'].map((d) => dueLabel(d, NOW))).toEqual(['Today', 'Tomorrow', 'Yesterday', 'Sunday', 'Dec 17', 'Dec 4', 'Jan 12', 'Sep 1, 2027', 'Dec 10, 2025', 'December', 'March 2027']);
  });

  test('reads what is typed, and takes the next one there is', () => {
    const read = (s: string) => readWhen(s, NOW);
    expect(['today', 'Tomorrow', 'tmr', 'next week', 'fri', 'thursday', 'jan 12', 'Dec 9', '12 jan', 'jan-12', '1/12', 'january 12th, 2028', 'march', '2026-12-31', '2027-02'].map(read)).toEqual([
      NOW, '2026-12-11', '2026-12-11', '2026-12-14', '2026-12-11', '2026-12-17', '2027-01-12', '2027-12-09', '2027-01-12', '2027-01-12', '2027-01-12', '2028-01-12', '2027-03', '2026-12-31', '2027-02',
    ]);
    expect(['', 'ma', 'soon', 'feb 30', '2026-13-01', '13/40', '12', 'jan 12 2028 4'].map(read)).toEqual(Array(8).fill(null));
    expect(nextWeek('2026-12-14')).toBe('2026-12-21');
  });

  test('takes `due:` out of the words', () => {
    expect(takeDue('Call Theo due:tomorrow', NOW)).toEqual({ text: 'Call Theo', due: '2026-12-11' });
    expect(takeDue('Call due:jan 12 with Theo', NOW)).toEqual({ text: 'Call with Theo', due: '2027-01-12' });
    expect(takeDue('due:fri, sweep the porch', NOW)).toEqual({ text: 'sweep the porch', due: '2026-12-11' });
    expect(takeDue('Read about due:process', NOW)).toEqual({ text: 'Read about due:process' });
  });
});

describe('the groups of the tasks page', () => {
  let line = 0;
  const task = (text: string, page: string, more: Partial<TaskView> = {}, updated = '2026-12-01T00:00:00Z'): TaskView =>
    ({ itemId: page, line: line++, text, done: false, item: { id: page, slug: page, title: page, updated, ...(/^\d/.test(page) && { kind: 'day' }) }, ...more }) as TaskView;
  const visit = (): Visit => ({ open: new Set(), changed: new Map() });
  const shown = (g: ReturnType<typeof groupTasks>) => g.groups.map((x) => [x.title, ...x.rows.map((r) => r.task.text)]);

  test('days', () => {
    expect(['2026-12-09', NOW, '2026-12-11', '2026-12-16', '2026-12-17', '2026-12', '2026-11', undefined].map((d) => whenOf(d, NOW))).toEqual(['late', 'today', 'week', 'week', 'later', 'later', 'late', 'none']);
    expect(isLate({ due: '2026-12', done: false }, NOW)).toBe(false);
    expect(isLate({ due: '2026-12-01', done: true }, NOW)).toBe(false);
  });

  test('by day: the soonest first, without a date the page that changed last, today’s note before that', () => {
    const rows = rowsOf([
      task('March', 'Lamp', { due: '2027-03' }),
      task('Old', 'Lamp'),
      task('New', 'Bench', {}, '2026-12-09T00:00:00Z'),
      task('Mine', NOW),
      task('Ides', 'Lamp', { due: '2027-03-15' }),
      task('Was due', 'Lamp', { due: '2026-12-01' }),
      task('Did it', 'Lamp', { done: true }),
    ]);
    const g = groupTasks(rows, 'date', NOW, visit());
    expect(shown(g)).toEqual([['Late', 'Was due'], ['Later', 'Ides', 'March'], ['No date', 'Mine', 'New', 'Old']]);
    expect(g.done.map((r) => r.task.text)).toEqual(['Did it']);
  });

  test('by page, in the order they are written', () => {
    const rows = rowsOf([task('One', 'Lamp', { due: '2026-12-20' }), task('Other', 'Bench', {}, '2026-12-09T00:00:00Z'), task('Two', 'Lamp')]);
    expect(shown(groupTasks(rows, 'page', NOW, visit()))).toEqual([['Bench', 'Other'], ['Lamp', 'One', 'Two']]);
  });

  test('what is ticked while you look stays where it was', () => {
    const before = [task('A', 'Bench', {}, '2026-12-09T00:00:00Z'), task('B', 'Lamp')];
    const v = visit();
    look(v, rowsOf(before));
    // Ticking B changed its page, which is the newest now.
    const after = rowsOf([before[0], { ...before[1], done: true, item: { ...before[1].item, updated: '2026-12-10T10:00:00Z' } }]);
    const g = groupTasks(after, 'date', NOW, v);
    expect(shown(g)).toEqual([['No date', 'A', 'B']]);
    expect(g.done).toEqual([]);
    expect(groupTasks(after, 'date', NOW, visit()).done).toHaveLength(1);
  });

  test('two tasks with the same words in one note are two', () => {
    expect(new Set(rowsOf([task('Water it', 'Lamp'), task('Water it', 'Lamp'), task('Water it', 'Bench')]).map((r) => r.key)).size).toBe(3);
  });

  test('found by their words or their page', () => {
    const t = task('Glue the ribs', 'Paper lantern');
    expect(matchesTask(t, 'lantern glue')).toBe(true);
    expect(matchesTask(t, 'glue bench')).toBe(false);
  });
});
