// Two edits of one text, made at the same time, put together line by line. For a day's note: you are writing in
// it while an agent, another tab or the phone adds something. Also how any editor takes in such an edit. Nothing anyone wrote is left out; at worst a line
// that was changed in both places is there twice.

/** Lines `from` up to `to` of the base became `lines`. */
interface Change {
  from: number;
  to: number;
  lines: string[];
}

/** With more lines than this added and taken out, everything between the first and the last difference is one change. */
const MOST_EDITS = 1000;
const NOWHERE = -9;

/** For each line of `a`, the line of `b` it became, with as few lines added and taken out as possible. -1: it is gone. */
function pairs(a: string[], b: string[]): Int32Array | null {
  const most = Math.min(a.length + b.length, MOST_EDITS);
  const mid = most + 1;
  // `far[mid + k]`: how far down `a` you get with this many edits, being k lines further in `a` than in `b`.
  const far = new Int32Array(2 * mid + 1).fill(NOWHERE);
  far[mid + 1] = 0;
  const rounds: Int32Array[] = [];
  const fromAbove = (v: Int32Array, k: number, n: number) => k === -n || (k !== n && v[mid + k - 1] < v[mid + k + 1]);
  for (let n = 0; n <= most; n++) {
    rounds.push(far.slice());
    for (let k = -n; k <= n; k += 2) {
      let x = fromAbove(far, k, n) ? far[mid + k + 1] : far[mid + k - 1] + 1;
      if (x < 0 || x > a.length || x - k > b.length || x < k) {
        far[mid + k] = NOWHERE;
        continue;
      }
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      far[mid + k] = x;
      if (x < a.length || x - k < b.length) continue;
      // There: go back the way it came and note the lines both have.
      const out = new Int32Array(a.length).fill(-1);
      let y = x - k;
      for (let r = n; r >= 0; r--) {
        const at = x - y;
        const last = fromAbove(rounds[r], at, r) ? at + 1 : at - 1;
        const [x0, y0] = r ? [rounds[r][mid + last], rounds[r][mid + last] - last] : [0, 0];
        while (x > x0 && y > y0) out[--x] = --y;
        [x, y] = [x0, y0];
      }
      return out;
    }
  }
  return null;
}

function changes(base: string[], next: string[]): Change[] {
  let start = 0;
  while (start < base.length && start < next.length && base[start] === next[start]) start++;
  let end = 0;
  while (end < base.length - start && end < next.length - start && base[base.length - 1 - end] === next[next.length - 1 - end]) end++;
  const a = base.slice(start, base.length - end);
  const b = next.slice(start, next.length - end);
  const became = pairs(a, b) ?? new Int32Array(a.length).fill(-1);
  const out: Change[] = [];
  let i = 0;
  let j = 0;
  const until = (toI: number, toJ: number) => {
    if (toI > i || toJ > j) out.push({ from: start + i, to: start + toI, lines: b.slice(j, toJ) });
    [i, j] = [toI + 1, toJ + 1];
  };
  became.forEach((line, n) => line >= 0 && until(n, line));
  until(a.length, b.length);
  return out;
}

/**
 * What to change in an editor that says `was` so it says `next`, place by place: the cursor, and what undo takes
 * back, stay with the lines they belong to. New lines go in after the end of the line above, so that the cursor
 * there stays there.
 */
export function editsTo(was: string, next: string): { from: number; to: number; insert: string }[] {
  const lines = was.split('\n');
  const starts = [0];
  for (const l of lines) starts.push(starts.at(-1)! + l.length + 1);
  return changes(lines, next.split('\n')).map((c) => {
    const text = c.lines.join('\n');
    if (c.from === c.to) return c.from ? { from: starts[c.from] - 1, to: starts[c.from] - 1, insert: `\n${text}` } : { from: 0, to: 0, insert: `${text}\n` };
    if (!c.lines.length) return c.from ? { from: starts[c.from] - 1, to: starts[c.to] - 1, insert: '' } : { from: 0, to: starts[c.to], insert: '' };
    const [from, to] = [starts[c.from], starts[c.to] - 1];
    const old = was.slice(from, to);
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let end = 0;
    while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
    return { from: from + start, to: to - end, insert: text.slice(start, text.length - end) };
  });
}

/** `a` is over where `b` begins. Two things added in the same place are not one before the other. */
const before = (a: Change, b: Change) => a.to <= b.from && a.from !== b.to;

/** What one side made of lines `from` up to `to`. */
function version(base: string[], list: Change[], from: number, to: number): string[] {
  const out: string[] = [];
  let at = from;
  for (const c of list) {
    out.push(...base.slice(at, c.from), ...c.lines);
    at = c.to;
  }
  return [...out, ...base.slice(at, to)];
}

/** When one goes on where the other stops, it says everything. */
const fuller = (mine: string, theirs: string) => (mine.startsWith(theirs) ? mine : theirs.startsWith(`${mine}\n`) ? theirs : null);

function both(mine: string[], theirs: string[]): string[] {
  if (!mine.length || !theirs.length) return [...mine, ...theirs];
  return fuller(mine.join('\n'), theirs.join('\n'))?.split('\n') ?? [...mine, ...theirs];
}

/**
 * `mine` and `theirs` both started as `base`. Blank lines at the end of `mine` count: that is where you are
 * about to write, so nothing of theirs ends up on that line.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  const top = (s: string) => s.replace(/^\n+/, '');
  const [b, m, t] = [top(base).trimEnd(), top(mine), top(theirs).trimEnd()];
  if (t === b || t === m.trimEnd()) return mine;
  if (m === b || !m.trim()) return theirs.replace(/\n+$/, '');
  // Both started the note. What was saved first goes first.
  if (!b) return fuller(m, t) ?? `${t}\n\n${m}`;

  const lines = b.split('\n');
  const ours = changes(lines, m.split('\n'));
  const others = changes(lines, t.split('\n'));
  const out: string[] = [];
  let at = 0;
  let i = 0;
  let j = 0;
  const put = (from: number, to: number, made: string[]) => {
    out.push(...lines.slice(at, from), ...made);
    at = to;
  };
  while (i < ours.length || j < others.length) {
    const a = ours[i];
    const c = others[j];
    if (!c || (a && before(a, c))) {
      put(a.from, a.to, a.lines);
      i++;
    } else if (!a || before(c, a)) {
      put(c.from, c.to, c.lines);
      j++;
    } else {
      const [i0, j0, from] = [i++, j++, Math.min(a.from, c.from)];
      let to = Math.max(a.to, c.to);
      for (;;) {
        if (ours[i]?.from < to) to = Math.max(to, ours[i++].to);
        else if (others[j]?.from < to) to = Math.max(to, others[j++].to);
        else break;
      }
      put(from, to, both(version(lines, ours.slice(i0, i), from, to), version(lines, others.slice(j0, j), from, to)));
    }
  }
  return top([...out, ...lines.slice(at)].join('\n'));
}
