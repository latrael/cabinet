// The search behind `/api/find`: what was typed, against every title and text in the library. The language and
// the scores are in core's find.ts. It answers while someone is typing, so it has to be quick.
import {
  contextOf,
  dayOf,
  findTest,
  folderName,
  folderOfPath,
  kindOf,
  likelyWords,
  parentFolder,
  parseFind,
  plainLine,
  plainWords,
  recentLift,
  shortTitle,
  tellingWords,
  titleScore,
  type FindQuery,
  type ItemSummary,
  type Library,
  type SearchHit,
  type Task,
  type TaskView,
} from '@cabinet/core';
import type { ServerContext } from './context.ts';

/** An item, ready to be compared. */
interface Entry {
  n: number;
  item: ItemSummary;
  kind: string;
  /** As `plainWords`, with and without the kind said in front of it. */
  titles: string[];
  tags: string[];
}

interface Shelf {
  key: string;
  entries: Entry[];
  byId: Map<string, Entry>;
  bySlug: Map<string, Entry>;
  tags: Set<string>;
  folders: string[];
  tasks: Array<Task & { plain: string }>;
  /** The words in titles and how many have them, for what was mistyped. */
  words?: Map<string, number>;
}

const shelves = new WeakMap<Library, Shelf>();

/** Every title, kept at hand until something in the index or the kinds changes. */
function shelfOf(lib: Library): Shelf {
  const { db } = lib.index;
  const { kinds, hash } = lib.kindsDoc();
  const { mine } = db.prepare('SELECT total_changes() AS mine').get() as { mine: number };
  const { data_version: others } = db.prepare('PRAGMA data_version').get() as { data_version: number };
  const key = `${mine} ${others} ${hash}`;
  const known = shelves.get(lib);
  if (known?.key === key) return known;

  const numbers = new Map((db.prepare('SELECT id, n FROM items').all() as Array<{ id: string; n: number }>).map((r) => [r.id, r.n]));
  const entries = lib.index.list({ sort: 'updated', limit: 1_000_000 }).items.map((item): Entry => {
    const kind = kindOf(item, kinds);
    return { n: numbers.get(item.id)!, item, kind: kind.id, titles: [...new Set([shortTitle(item.title, kind), item.title].map(plainWords))], tags: item.tags.map(plainWords) };
  });
  const folders = new Set<string>();
  for (const e of entries) for (let f = folderOfPath(e.item.path); f && !folders.has(f); f = parentFolder(f)) folders.add(f);
  const shelf: Shelf = {
    key,
    entries,
    byId: new Map(entries.map((e) => [e.item.id, e])),
    bySlug: new Map(entries.map((e) => [e.item.slug, e])),
    tags: new Set(entries.flatMap((e) => e.item.tags.map((t) => t.toLowerCase()))),
    folders: [...folders],
    tasks: lib.index.tasks({ limit: 20_000 }).map((t) => ({ ...t, plain: plainWords(t.text) })),
  };
  shelves.set(lib, shelf);
  return shelf;
}

// ------------------------------------------------------------ words in texts

/**
 * A word for the full-text index, which has its own way with accents and letters: as it was typed, without what would
 * end the quotes. `plainWords` is for titles, and takes Korean and Cyrillic letters apart.
 */
const ftsWord = (word: string) => word.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
/** The start of a word as the full-text index looks for it. */
const starts = (word: string) => `"${ftsWord(word)}" *`;
/** A word of which only part of the ending was typed: the index keeps "listening" as "listen", so "listeni" is not in it. */
const HALF_ENDING = /(?:at(?:i(?:on?)?)?|i(?:ng?|es?|ed?)?|ne?(?:ss?)?|me?(?:nt?)?|ly?|e|y)$/;
const shorter = (word: string) => word.replace(HALF_ENDING, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');

/**
 * Words the index keeps only a letter or two of, "ines" as "in", and so finds in nearly everything. They have to be in
 * the text the way they were typed.
 */
const CUT_SHORT = /^\p{L}{1,2}(?:ing|ied|ies|ed|es|s|e)$/u;
const ALL_TEXT = "title || ' ' || why || ' ' || notes || ' ' || content || ' ' || tags";
function asTyped(words: readonly string[], columns = ALL_TEXT) {
  const cut = words.filter((w) => CUT_SHORT.test(plainWords(w))).map((w) => [...new Set([plainWords(w), w.toLowerCase()])]);
  return {
    // The first half only makes it quick: the second is six times slower.
    sql: cut.map((ways) => ` AND (${ways.map(() => `((${columns}) LIKE ? AND lower(' ' || ${columns}) GLOB ?)`).join(' OR ')})`).join(''),
    values: cut.flat().flatMap((w) => [`%${w}%`, `*[^a-z]${w}*`]),
  };
}

/** What the index finds for a query, which is made of these words. */
function inTexts(lib: Library, query: string, words: readonly string[], columns?: string): Map<number, number> {
  const typed = asTyped(words, columns);
  const rows = lib.index.db.prepare(`SELECT rowid AS n, -bm25(fts, 10.0, 5.0, 3.0, 1.0, 6.0) AS score FROM fts WHERE fts MATCH ?${typed.sql}`).all(query, ...typed.values) as Array<{ n: number; score: number }>;
  return new Map(rows.map((r) => [r.n, r.score]));
}
function anywhere(lib: Library, word: string): boolean {
  const typed = asTyped([word]);
  return !!lib.index.db.prepare(`SELECT 1 FROM fts WHERE fts MATCH ?${typed.sql} LIMIT 1`).get(starts(word), ...typed.values);
}

type Scores = Map<Entry, number>;

/** Everything with all of the words (or, with `some`, any of them), and how well it answers: titles first, then tags, then texts. */
function match(lib: Library, shelf: Shelf, typed: readonly string[], some = false): Scores {
  const all = typed.map(plainWords).filter(Boolean);
  const words = tellingWords(typed);
  const asSaid = new Map(typed.map((w) => [plainWords(w), w]));
  const out: Scores = new Map();
  if (!words.length) return out;
  // A last word of one letter is only just begun: it says something about titles, and nothing yet about texts.
  const begun = words.at(-1)!.length === 1 && words.at(-1) === all.at(-1);
  const sought = begun ? words.slice(0, -1) : words;
  const query = sought
    .map((w) => {
      const short = shorter(w);
      const said = asSaid.get(w) ?? w;
      return starts(short.length > 2 && short !== w && !anywhere(lib, said) ? short : said);
    })
    .join(' AND ');
  // As they were typed, accents and all.
  const raw = typed.filter((w) => sought.includes(plainWords(w)));
  const texts = sought.length && !some ? inTexts(lib, query, raw) : new Map<number, number>();
  if (some) for (const w of raw) for (const [n, score] of inTexts(lib, starts(w), [w])) texts.set(n, (texts.get(n) ?? 0) + score);
  const inTitles = sought.length && !some ? inTexts(lib, `{title} : (${query})`, raw, 'title') : undefined;
  const top = Math.max(...texts.values(), 1e-9);
  const now = Date.now();
  for (const e of shelf.entries) {
    const text = texts.get(e.n);
    let title = Math.max(...e.titles.map((t) => Math.max(titleScore(t, words), all.length > words.length ? titleScore(t, all) : 0)));
    // Another form of the word: lamps for lamp.
    if (title < 60 && !begun && inTitles?.has(e.n)) title = 60;
    if (!title && text === undefined) continue;
    const share = text === undefined ? 0 : text / top;
    let score = title + share;
    if (!title) {
      const tagged = e.tags.includes(words.join(' ')) || words.every((w) => e.tags.some((t) => t.startsWith(w)));
      const said = words.filter((w) => e.titles.some((t) => ` ${t}`.includes(` ${w}`))).length / words.length;
      score = (tagged ? 30 : 15 * said) + 10 * share;
    }
    out.set(e, score + recentLift(e.item.updated, now));
  }
  return out;
}

/** When nothing has the words: the same with a mistyped one put right, going by the words in titles. */
function corrected(lib: Library, shelf: Shelf, typed: readonly string[]): { words: string[]; scores: Scores } | null {
  const words = tellingWords(typed);
  const asSaid = new Map(typed.map((w) => [plainWords(w), w]));
  const said = (w: string) => asSaid.get(w) ?? w;
  shelf.words ??= shelf.entries.reduce((m, e) => {
    for (const w of new Set(e.titles.flatMap((t) => t.split(' ')))) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  }, new Map<string, number>());
  const options = words.map((w, i) => (w.includes(' ') || anywhere(lib, said(w)) ? [w] : likelyWords(w, shelf.words!, i === words.length - 1).slice(0, 3)));
  if (options.some((o) => !o.length) || options.every((o, i) => o[0] === words[i])) return null;
  const scores: Scores = new Map();
  const used = new Set<string>();
  // Each thing it could have been counts; the other words are taken at their likeliest.
  for (const [i, list] of options.entries()) {
    for (const option of list.slice(i && list.length === 1 ? 1 : 0)) {
      const attempt = options.map((o, j) => (j === i ? option : o[0]));
      const found = match(lib, shelf, attempt.map(said));
      if (found.size) for (const w of attempt) used.add(w);
      for (const [e, s] of found) scores.set(e, Math.max(s, scores.get(e) ?? 0));
    }
  }
  return scores.size ? { words: [...used], scores } : null;
}

// ------------------------------------------------------------ the answer

export interface FindOptions {
  /** Only this kind, `canvas` or `task`. The counts are for all of them. */
  kind?: string;
  limit?: number;
  tz?: string;
}

export interface FindAnswer {
  query: FindQuery;
  hits: SearchHit[];
  /** How many there are of each kind, and tasks under `task`. */
  counts: Record<string, number>;
  tasks: TaskView[];
  /** Note folders called that. */
  folders: string[];
  /** The words to mark. */
  marks: string[];
  /** Nothing had what was typed: these are for other words, or for only some of them. */
  instead?: 'like' | 'some';
  /** Nothing was typed: this many were opened last, the rest changed last. */
  opened?: number;
}

const textOf = (lib: Library, shelf: Shelf, e: Entry, words: string[]): string => {
  const t = lib.index.textFor(e.item.id);
  const plain = (md: string) => plainLine(md, (slug) => shelf.bySlug.get(slug)?.item.title);
  const start = e.item.type === 'note' && t?.notes ? contextOf(plain(t.notes.slice(0, 600)), []) : (e.item.excerpt ?? '');
  if (!words.length) return start;
  for (const raw of [t?.why, t?.notes, t?.content]) {
    if (!raw) continue;
    // Long saved texts: look near the first place it is in, not at all of it.
    const first = raw.length > 20_000 ? raw.toLowerCase().search(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.flatMap((w) => w.split(' ')).join('|')})`, 'u')) : 0;
    if (first < 0) continue;
    const line = contextOf(plain(raw.slice(Math.max(0, first - 400), first + 20_000)), words);
    if (words.some((w) => w.split(' ').some((x) => plainWords(line).includes(x)))) return line;
  }
  return start;
};

function read(ctx: ServerContext, text: string, opts: FindOptions) {
  const { lib } = ctx;
  const shelf = shelfOf(lib);
  const kinds = lib.kinds();
  const query = parseFind(text, kinds, dayOf(new Date(), opts.tz));
  const pinned = query.filters.some((f) => f.key === 'is') ? lib.pinnedIds() : undefined;
  const world = { tz: opts.tz, tags: shelf.tags, pinned };
  const passes = findTest(query, kinds, world);
  // What has one of the words it shouldn't.
  const out = new Set<number>();
  for (const w of query.without.filter(plainWords)) for (const n of inTexts(lib, `"${ftsWord(w)}"`, [w]).keys()) out.add(n);
  return { lib, shelf, kinds, query, world, allowed: (e: Entry) => !out.has(e.n) && passes(e.item) };
}

export function find(ctx: ServerContext, text: string, opts: FindOptions = {}): FindAnswer {
  const limit = opts.limit ?? 30;
  const { lib, shelf, kinds, query, world, allowed } = read(ctx, text, opts);
  const answer: FindAnswer = { query, hits: [], counts: {}, tasks: [], folders: [], marks: tellingWords(query.words) };
  const words = answer.marks;
  const narrowed = query.filters.length > 0 || query.without.length > 0;

  let scores: Scores = new Map();
  if (words.length) {
    scores = match(lib, shelf, query.words);
    if (!scores.size) {
      const like = corrected(lib, shelf, query.words);
      if (like) {
        scores = like.scores;
        answer.marks = like.words;
        answer.instead = 'like';
      } else if (words.length > 1) {
        scores = match(lib, shelf, query.words, true);
        answer.instead = 'some';
      }
    }
  }
  let found = (words.length ? [...scores.keys()] : shelf.entries).filter(allowed);
  for (const e of found) answer.counts[e.kind] = (answer.counts[e.kind] ?? 0) + 1;
  if (opts.kind) found = found.filter((e) => e.kind === opts.kind);

  if (words.length) found.sort((a, b) => scores.get(b)! - scores.get(a)! || b.item.updated.localeCompare(a.item.updated));
  else if (query.filters.some((f) => f.key === 'made')) found.sort((a, b) => b.item.created.localeCompare(a.item.created));
  else if (!narrowed && !opts.kind) {
    // Nothing typed yet: what was opened last, then what changed last.
    const opens = [...lib.state.opens()].sort((a, b) => b[1].last.localeCompare(a[1].last)).flatMap(([id]) => shelf.byId.get(id) ?? []);
    const recent = opens.filter((e) => e.item.status !== 'archived').slice(0, limit);
    answer.opened = recent.length;
    found = [...new Set([...recent, ...found])];
  }
  answer.hits = found.slice(0, limit).map((e) => {
    const score = scores.get(e) ?? 0;
    return { item: e.item, score, field: !words.length || score >= 50 ? 'title' : score >= 30 ? 'tag' : 'note', snippet: textOf(lib, shelf, e, answer.marks) };
  });

  if (words.length || narrowed || opts.kind === 'task') {
    // The tasks of a page go by what the page is, except that a task is no kind of page.
    const rest = { filters: query.filters.filter((f) => f.key !== 'kind') };
    const inPage = findTest(rest, kinds, world);
    const wanted = query.filters.filter((f) => f.key === 'kind' && !f.not);
    if (!wanted.length || wanted.some((f) => f.value === 'task')) {
      const tasks = shelf.tasks
        .map((t) => ({ t, score: words.length ? titleScore(t.plain, answer.marks) : 1, page: shelf.byId.get(t.itemId) }))
        .filter((x) => x.score >= (words.length ? 70 : 1) && x.page && inPage(x.page.item) && !query.without.some((w) => ` ${x.t.plain}`.includes(` ${plainWords(w)}`)));
      answer.counts.task = tasks.filter((x) => !x.t.done).length;
      const all = opts.kind === 'task' || wanted.length > 0;
      if (all || !opts.kind) {
        answer.tasks = tasks
          .filter((x) => all || !x.t.done)
          .sort((a, b) => Number(a.t.done) - Number(b.t.done) || b.score - a.score)
          .slice(0, all ? limit : 4)
          .map(({ t: { plain: _, ...t }, page }) => ({ ...t, item: page!.item }));
      }
    }
  }
  if (words.length && !narrowed && !opts.kind) {
    answer.folders = shelf.folders
      .map((f) => ({ f, score: titleScore(plainWords(folderName(f)), words) }))
      .filter((x) => x.score >= 70)
      .sort((a, b) => b.score - a.score || a.f.length - b.f.length)
      .slice(0, 4)
      .map((x) => x.f);
  }
  return answer;
}

/** What is close in meaning but doesn't have the words. Asked for after the rest, because a model has to read the question. */
export async function findClose(ctx: ServerContext, text: string, opts: FindOptions = {}): Promise<SearchHit[]> {
  if (!ctx.ai) return [];
  const { lib, shelf, query, allowed } = read(ctx, text, opts);
  if (tellingWords(query.words).join('').length < 3) return [];
  const exact = match(lib, shelf, query.words);
  const { hits } = await ctx.ai.search(query.words.join(' '), { status: ['inbox', 'library'], limit: 40 }).catch(() => ({ hits: [] as SearchHit[] }));
  return hits
    .filter((h) => {
      const e = shelf.byId.get(h.item.id);
      return h.field === 'semantic' && e && !exact.has(e) && allowed(e) && (!opts.kind || e.kind === opts.kind);
    })
    .slice(0, opts.limit ?? 6);
}
