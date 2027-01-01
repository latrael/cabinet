// Tasks: the checkboxes in notes, gathered into one list. A task is a line of Markdown,
// `- [ ] Call the framer due:2026-12-31`. Pure module (no Node imports), shared with the web app.
import { findSection, setSection } from './format.ts';

export interface ParsedTask {
  /** Line of the body, from 0. */
  line: number;
  /** The words, without the checkbox and the date. */
  text: string;
  done: boolean;
  /** `2026-12-31`, or `2026-12` for some time that month. */
  due?: string;
}

const TASK_RE = /^((?:\s|>)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;
const DUE_RE = /(?:^|\s)due:(\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)(?=$|[\s.,;)])/;
/** What was saved from the web is not a list of things to do. */
const NOT_MINE = new Set(['content', 'timestamps']);

export function isDue(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(s);
}

/** A task's words and its date. */
export function splitDue(raw: string): { text: string; due?: string } {
  const m = DUE_RE.exec(raw);
  return m ? { text: (raw.slice(0, m.index) + raw.slice(m.index + m[0].length)).replace(/\s{2,}/g, ' ').trim(), due: m[1] } : { text: raw.trim() };
}

/** The checkboxes the owner wrote. `saved`: the item was saved from somewhere, so all that comes after "Content" is that text, headings and all. */
export function parseTasks(body: string, saved = false): ParsedTask[] {
  const out: ParsedTask[] = [];
  let fence = false;
  let skip = false;
  let over = false;
  body.split('\n').forEach((line, n) => {
    if (/^(?:\s|>)*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return;
    const h = /^##\s+(.+?)\s*$/.exec(line)?.[1].toLowerCase();
    if (h) skip = NOT_MINE.has(h);
    if (saved && h === 'content') over = true;
    if (skip || over) return;
    const m = TASK_RE.exec(line);
    if (!m) return;
    const { text, due } = splitDue(m[4]);
    if (text) out.push({ line: n, text, done: m[2] !== ' ', due });
  });
  return out;
}

export interface TaskChange {
  done?: boolean;
  text?: string;
  /** Null takes the date off. */
  due?: string | null;
}

/**
 * The body with one task changed. The task is found by its words, near the line it was last seen on,
 * so an edit made elsewhere in the note meanwhile does no harm. Null when it is gone.
 */
export function changeTask(body: string, task: Pick<ParsedTask, 'line' | 'text'>, change: TaskChange, saved = false): string | null {
  const found = parseTasks(body, saved)
    .filter((t) => t.text === task.text)
    .sort((a, b) => Math.abs(a.line - task.line) - Math.abs(b.line - task.line))[0];
  if (!found) return null;
  const lines = body.split('\n');
  const m = TASK_RE.exec(lines[found.line])!;
  const due = change.due === undefined ? found.due : (change.due ?? undefined);
  const words = change.text === undefined ? found.text : change.text.replace(/\s+/g, ' ').trim() || found.text;
  // Ticking a box leaves the rest of the line exactly as it was written.
  const rest = change.text === undefined && change.due === undefined ? m[4] : [words, due && `due:${due}`].filter(Boolean).join(' ');
  lines[found.line] = m[1] + ((change.done ?? found.done) ? (m[2] === 'X' ? 'X' : 'x') : ' ') + m[3] + rest;
  return lines.join('\n');
}

export const taskLine = (text: string, due?: string, done = false) => `- [${done ? 'x' : ' '}] ${text.replace(/\s+/g, ' ').trim()}${due ? ` due:${due}` : ''}`;

/** The body with one more task: under its "Tasks" heading when it has one, or else at the end of what the owner wrote. */
export function appendTask(body: string, text: string, due?: string, { done = false, saved = false } = {}): string {
  const line = taskLine(text, due, done);
  const [content] = [...NOT_MINE].flatMap((h) => findSection(body, h) ?? []).sort((a, b) => a.start - b.start);
  const section = findSection(body, 'Tasks');
  // A saved article can have a "Tasks" of its own.
  if (section && !(saved && content && section.start > content.start)) return setSection(body, 'Tasks', `${body.slice(section.bodyStart, section.end).trim()}\n${line}`.trim());
  const mine = (content ? body.slice(0, content.start) : body).replace(/\s+$/, '');
  const last = mine.slice(mine.lastIndexOf('\n') + 1);
  const gap = !mine ? '' : TASK_RE.test(last) && !last.startsWith('>') ? '\n' : '\n\n';
  return `${mine}${gap}${line}\n${content ? '\n' + body.slice(content.start) : ''}`;
}
