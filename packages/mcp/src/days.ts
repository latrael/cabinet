// MCP tools for the day, tasks and finds: get_day, add_to_day, list_tasks, set_task, leave_find.
// A day is the owner's: it starts and ends by their clock (see `todayOf` in fields.ts).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FIND_TYPES, MAX_FINDS, addDays, dayTitle, findKey, isDue, kindIdOf, parseTasks, splitDue, type FindType, type ItemSummary, type Kind, type Library, type Task } from '@cabinet/core';
import { dayFrom, findKind, sameWords, todayOf, zoneOf, type ToolContext } from './fields.ts';

/** Lists in a day are cut off here: an import of a hundred links is not a hundred lines to read. */
const MAX_DAY_ITEMS = 40;
const MAX_TASKS = 100;
/** What fits under "Found overnight". */
const MAX_FIND_TEXT = 280;

const short = (i: ItemSummary, kinds: Kind[]) => ({ slug: i.slug, title: i.title, kind: kindIdOf(i, kinds) });

/** Text put after what is there. */
export const appended = (body: string, text: string) => (body.trim() ? `${body.replace(/\s+$/, '')}\n\n` : '') + text.trim() + '\n';

/** A date for a task: a day, or a month for some time that month. */
function dueFrom(value: string, lib: Library): string {
  const v = value.trim();
  return isDue(v) && v.length === 7 ? v : dayFrom(v, lib);
}

function getDay(ctx: ToolContext, a: { day?: string }) {
  const lib = ctx.lib();
  const day = dayFrom(a.day, lib);
  const today = todayOf(lib);
  const kinds = lib.kinds();
  const view = lib.days(day, day, zoneOf(lib))[0];
  const note = view?.note ? lib.read(view.note.id) : null;
  const some = (items: ItemSummary[] = []) => items.slice(0, MAX_DAY_ITEMS).map((i) => short(i, kinds));
  const more = (view?.made.length ?? 0) > MAX_DAY_ITEMS || (view?.changed.length ?? 0) > MAX_DAY_ITEMS;
  const late = day === today ? tasks(lib, { done: false, dueBy: addDays(today, -1) }).filter((t) => t.due!.length === 10 || t.due! < today.slice(0, 7)) : [];
  return {
    day,
    title: dayTitle(day),
    ...(day !== today && { today }),
    note: note && { slug: note.slug, hash: note.hash, body: note.body },
    due: (view?.due ?? []).map(({ item, ...t }) => describeTask(t, item, kinds)),
    ...(late.length && { overdue: late.map((t) => describeTask(t, t.item, kinds)) }),
    made: some(view?.made),
    changed: some(view?.changed),
    ...(more && { cut_off: `Only the first ${MAX_DAY_ITEMS} of each list. In all: ${view.made.length} made, ${view.changed.length} changed.` }),
  };
}

// ------------------------------------------------------------ tasks

function tasks(lib: Library, q: Parameters<Library['index']['tasks']>[0]): Array<Task & { item: ItemSummary }> {
  const list = lib.index.tasks(q);
  const items = new Map(lib.index.getSummaries([...new Set(list.map((t) => t.itemId))]).map((i) => [i.id, i]));
  return list.flatMap((t) => (items.has(t.itemId) ? [{ ...t, item: items.get(t.itemId)! }] : []));
}

function describeTask(t: Omit<Task, 'itemId'>, item: ItemSummary, kinds: Kind[]) {
  return { task: t.text, ...(t.due && { due: t.due }), ...(t.done && { done: true }), page: item.slug, title: item.title, kind: kindIdOf(item, kinds), line: t.line };
}

/** The item a task is or goes on: a page, or a day's note. Null when that day has no note yet. */
function pageFrom(ctx: ToolContext, ref: string): { id: string } | { day: string } {
  const lib = ctx.lib();
  let day: string;
  try {
    day = dayFrom(ref || 'today', lib);
  } catch {
    return { id: ctx.resolve(ref).id };
  }
  const note = lib.dayNote(day);
  return note ? { id: note.id } : { day };
}

function listTasks(ctx: ToolContext, a: { page?: string; kind?: string; due_by?: string; done?: boolean }) {
  const lib = ctx.lib();
  const kinds = lib.kinds();
  const kind = a.kind ? findKind(lib, a.kind).id : undefined;
  const page = a.page ? pageFrom(ctx, a.page) : undefined;
  const dueBy = a.due_by ? dueFrom(a.due_by, lib) : undefined;
  const found = page && 'day' in page ? [] : tasks(lib, { done: a.done ?? false, itemId: page?.id, dueBy }).filter((t) => !kind || kindIdOf(t.item, kinds) === kind);
  return { today: todayOf(lib), total: found.length, tasks: found.slice(0, MAX_TASKS).map((t) => describeTask(t, t.item, kinds)) };
}

interface SetTask {
  task?: string;
  page?: string;
  line?: number;
  text?: string;
  due?: string | null;
  done?: boolean;
}

function findTask(ctx: ToolContext, a: SetTask): Task {
  const lib = ctx.lib();
  const page = a.page === undefined ? undefined : pageFrom(ctx, a.page);
  if (page && 'day' in page) throw new Error(`There is no note for ${page.day} yet, so it has no tasks.`);
  const all = page ? parseTasks(lib.read(page.id).body).map((t): Task => ({ ...t, itemId: page.id })) : lib.index.tasks({ limit: 100_000 });
  const fits = all.filter((t) => sameWords(t.text, a.task!) && (a.line === undefined || t.line === a.line));
  // Of two that read the same, the one that isn't yet what was asked for is meant.
  const open = a.done === undefined ? fits.filter((t) => !t.done) : fits.filter((t) => t.done !== a.done);
  const [hit, ...rest] = open.length ? open : fits;
  const where = (t: Task) => `${lib.index.getSummary(t.itemId)?.slug} (line ${t.line})`;
  if (rest.length) throw new Error(`${rest.length + 1} tasks say “${a.task}”: ${[hit, ...rest].map(where).join(', ')}. Say which with page and line.`);
  if (hit) return hit;
  const there = page ? all.filter((t) => !t.done).map((t) => `“${t.text}”`) : [];
  throw new Error(`No task says “${a.task}”${page ? ' on that page' : ''}.${there.length ? ` Open there: ${there.slice(0, 20).join(', ')}.` : ''} Give its words exactly as list_tasks does.`);
}

function setTask(ctx: ToolContext, a: SetTask) {
  const lib = ctx.lib();
  // Words may come as a whole line, with the checkbox and the date in it.
  const said = a.text === undefined ? undefined : splitDue(a.text.replace(/\s+/g, ' ').replace(/^ ?[-*] (\[[ xX]\] )?/, ''));
  const due = a.due ? dueFrom(a.due, lib) : a.due === undefined ? said?.due : null;
  let item;
  let text: string;
  if (a.task === undefined) {
    if (!said?.text) throw new Error('Give text to add a task, or task to say which one to change.');
    const page = pageFrom(ctx, a.page ?? 'today');
    text = said.text;
    item = lib.addTask('id' in page ? { itemId: page.id } : page, text, due ?? undefined, ctx.author);
    if (a.done) item = lib.changeTask({ itemId: item.id, line: Number.MAX_SAFE_INTEGER, text }, { done: true }, ctx.author);
  } else {
    if (!said?.text && a.due === undefined && a.done === undefined) throw new Error('Say what to change: done, text or due.');
    const task = findTask(ctx, a);
    text = said?.text || task.text;
    item = lib.changeTask(task, { done: a.done, text: said?.text, due }, ctx.author);
  }
  ctx.changed(item.id);
  const now = parseTasks(item.body).filter((t) => t.text === text);
  return { [a.task === undefined ? 'added' : 'changed']: describeTask(now.at(-1) ?? { text, line: 0, done: !!a.done }, lib.index.getSummary(item.id)!, lib.kinds()) };
}

// ------------------------------------------------------------ finds

function leaveFind(ctx: ToolContext, a: { type: FindType; text: string; items?: string[] }) {
  const lib = ctx.lib();
  const items = (a.items ?? []).map(ctx.resolve);
  const ids = [...new Set(items.map((i) => i.id))];
  if (a.type === 'link') {
    if (ids.length !== 2) throw new Error('A link is between two items: give both in items.');
    const linked = (from: string, to: string) => lib.index.outgoing(from).some((l) => l.targetId === to);
    if (linked(ids[0], ids[1]) || linked(ids[1], ids[0])) throw new Error(`“${items[0].title}” and “${items[1].title}” are linked already.`);
  }
  if (a.type === 'next' && !ids.length) throw new Error('Say in items what there is to pick up again.');
  const find = { type: a.type, text: a.text.replace(/\s+/g, ' ').trim(), items: ids };
  if (lib.state.hasFind(findKey(find))) throw new Error('The owner was shown this before. What they dismissed is not brought up again.');
  // One whose item was deleted isn't shown, so it takes no room.
  const waiting = lib.state.finds('new').filter((f) => lib.index.getSummaries(f.items).length === f.items.length);
  if (waiting.length >= MAX_FINDS) throw new Error(`${waiting.length} finds already wait for the owner, and that is the most there can be. Nothing was left. Try again once they have been through them.`);
  const left = lib.state.addFind({ ...find, by: ctx.author })!;
  lib.emit('event', { kind: 'finds', origin: 'app', author: ctx.author });
  return { left: { id: left.id, type: left.type, text: left.text, items: items.map((i) => i.slug) }, note: 'The owner sees it on Home and keeps or dismisses it.' };
}

export function registerDayTools(server: McpServer, ctx: ToolContext) {
  const day = z.string().optional().describe('YYYY-MM-DD, today (default), yesterday or tomorrow');

  server.registerTool(
    'get_day',
    {
      title: 'Read a day',
      description:
        "One day of the owner's: its daily note, the tasks due (and for today, what is overdue), and what was made and changed. Days go by the owner's own clock, so this is also how to find out what day it is for them.",
      inputSchema: { day },
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async (a: { day?: string }) => ctx.json(getDay(ctx, a))),
  );

  server.registerTool(
    'add_to_day',
    {
      title: 'Add to the daily note',
      description:
        "Add Markdown to the end of the owner's daily note when they ask you to log or jot something down. Makes the note when that day has none, and never changes what is there. For something to do, use set_task.",
      inputSchema: { text: z.string().min(1), day },
    },
    ctx.guard(async (a: { text: string; day?: string }) => {
      const lib = ctx.lib();
      const when = dayFrom(a.day, lib);
      if (!a.text.trim()) throw new Error('There is nothing to add.');
      const there = lib.dayNote(when);
      const note = there ? lib.update(there.id, { body: appended(lib.read(there.id).body, a.text) }, ctx.author, `add to ${dayTitle(when)}`) : lib.ensureDay(when, ctx.author, a.text.trim());
      ctx.changed(note.id);
      return ctx.json({ day: when, slug: note.slug, hash: note.hash, ...(!there && { made: true }) });
    }),
  );

  server.registerTool(
    'list_tasks',
    {
      title: 'Tasks',
      description: "The owner's tasks: the checkboxes in all their notes, with the page each is on. Open ones unless done is true, dated ones first.",
      inputSchema: {
        due_by: z.string().optional().describe('Only tasks due on or before this day: YYYY-MM-DD, today or tomorrow'),
        page: z.string().optional().describe('Only on this page: id, slug or title, or a day for its daily note'),
        kind: z.string().optional().describe('Only on pages of this kind, such as project'),
        done: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async (a: { page?: string; kind?: string; due_by?: string; done?: boolean }) => ctx.json(listTasks(ctx, a))),
  );

  server.registerTool(
    'set_task',
    {
      title: 'Add or change a task',
      description:
        "Add a task, tick one off, reword it or date it, when the owner asks. To add: text, and page (today's note when left out). To change: task, its words as list_tasks gives them, and what changes.",
      inputSchema: {
        task: z.string().optional().describe('The task to change, by its words. Leave it out to add one'),
        page: z.string().optional().describe('The page it is on or goes on: id, slug or title, or a day'),
        line: z.number().int().optional().describe('Which one, when two on a page say the same'),
        text: z.string().optional().describe('The new words'),
        due: z.string().nullable().optional().describe('YYYY-MM-DD, today, tomorrow, or YYYY-MM for some time that month. null takes the date off'),
        done: z.boolean().optional(),
      },
    },
    ctx.guard(async (a: SetTask) => ctx.json(setTask(ctx, a))),
  );

  server.registerTool(
    'leave_find',
    {
      title: 'Leave a find',
      description: `Leave one thing for the owner to see under "Found overnight" on Home: two items that belong together (link), something to pick up again (next) or an idea they could have (idea). For work you do on your own, such as a nightly look through the library. At most ${MAX_FINDS} wait at once and nothing is shown twice, so leave only what is worth their time. Write it as you would say it to them. Never put personal or sensitive facts in it: health, money, other people's business.`,
      inputSchema: {
        type: z.enum(FIND_TYPES),
        text: z.string().min(10).max(MAX_FIND_TEXT).describe('One or two sentences'),
        items: z.array(z.string()).max(5).optional().describe('The items it is about: two for link, at least one for next'),
      },
    },
    ctx.guard(async (a: { type: FindType; text: string; items?: string[] }) => ctx.json(leaveFind(ctx, a))),
  );
}
