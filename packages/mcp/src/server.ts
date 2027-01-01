import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import {
  ConflictError,
  ITEM_TYPES,
  NOTE_KIND,
  StaleError,
  fieldsOf,
  findChoices,
  findTest,
  folderOfPath,
  getSection,
  hasFilters,
  kindIdOf,
  kindMatch,
  isSourceType,
  parseFind,
  parseTasks,
  plainWords,
  profileFor,
  type FindQuery,
  type Item,
  type ItemSummary,
  type Library,
  type SearchHit,
  type Status,
} from '@cabinet/core';
import { DELETED_NOTE, commitBeforeDelete, registerCanvasTools } from './canvases.ts';
import { appended, registerDayTools } from './days.ts';
import { changeOfKind, checkFilters, checkPicture, findKind, newOfKind, ownFields, todayOf, zoneOf, type FieldsInput, type ToolContext } from './fields.ts';
import { registerHomeTools } from './home.ts';
import { registerKindTools } from './kinds.ts';

/** What the MCP tools need. Everything is resolved lazily so a restored library is picked up. */
export interface McpDeps {
  lib: () => Library;
  /** Agent name; writes are committed as `agent:<name>` and captured_via `mcp:<name>`. */
  agent: string;
  /** Optional session defaults injected by the harness/transport for attribution. */
  defaults?: {
    threadId?: string;
    threadTitle?: string;
  };
  search?: (q: string, opts: { type?: string | string[]; status?: string | string[]; tag?: string; limit?: number }) => Promise<{ hits: SearchHit[]; mode: string }>;
  related?: (text: string, opts: { excludeIds?: string[]; limit?: number }) => Promise<Array<{ item: ItemSummary; score: number; reason: string }>>;
  capture?: (input: {
    url?: string;
    text?: string;
    kind?: 'text' | 'quote' | 'note';
    title?: string;
    why?: string;
    tags?: string[];
    author?: string;
    via: string;
  }) => Promise<{ item: Item; duplicate?: boolean }>;
  onChanged?: (id: string) => void;
}

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });

function brief(i: ItemSummary) {
  return { id: i.id, slug: i.slug, title: i.title, type: i.type, status: i.status, created: i.created, why: i.why, tags: i.tags, url: i.url };
}

/** What a client tells its model about Cabinet. Some cut this off at 2 KB, so it has to fit. */
export const INSTRUCTIONS = `Cabinet is the user's home base and personal library: what they save (links, articles, videos with transcripts, PDFs, images, voice memos, thoughts), their notes, projects, ideas, tasks and a note for each day.
When the user asks whether they saved, read, watched, noted or thought about something ("did I save anything about X?", "my ideas on Z"), they mean Cabinet: call search first, then get_item for the full text. Don't look in local files or your own memory instead, and don't answer "nothing saved" without searching.
Stay away from Cabinet for general questions and coding work that doesn't involve the user's own material.
- get_profile is how the user wants to be worked with; call it if your client hasn't given it to you. Never edit it: suggest_profile_edit proposes what you learned.
- Write only when asked: capture saves a link or a thought, create_note a longer text, add_to_day goes in the day's note. Link items as [[slug]]. Replacing a body needs the hash from get_item.
- Kinds say what an item is (project, idea, class, reading, person, or the user's own), with fields such as stage. list_kinds shows them, search filters by them ("kind:project stage:active"), set_fields changes them on an item, edit_kind changes the kinds.
- get_day is the user's day: its note, what is due, made and changed. Tasks are checkboxes in notes: list_tasks, set_task.
- get_home, edit_home: the Home page and pins the user arranged. Change them only when asked.
- leave_find puts something you noticed on Home, to keep or dismiss, when you were set to look through the library. Nothing personal or sensitive goes in a find.
- Notes sit in folders: list_notes, move_note.
- Canvases are boards of items, text cards and arrows: list_canvases, get_canvas, add_to_canvas, remove_from_canvas. Don't edit .canvas files.
- Delete (delete_item, delete_canvas) only what the user asks you to. If it isn't clear which, or whether off a canvas or gone from Cabinet, ask.
Every change is committed to git under your agent name, so the user can revert it.`;

/** Item types agents can filter on. Projects from older libraries are found by their kind; collections left the product. */
const FILTER_TYPES = ITEM_TYPES.filter((t) => t !== 'project' && t !== 'collection') as [string, ...string[]];

/** What `capture` has always called the form of a text. Anything else in `kind` is one of the owner's kinds. */
const TEXT_FORMS = ['text', 'quote', 'note'] as const;

const FIELDS = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])).optional();
const FIELDS_HELP = 'Field values by id, such as {"stage":"Active","next":"Call the framer","people":["mina-okafor"]}. See list_kinds';

export function createCabinetMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: 'cabinet', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const author = `agent:${deps.agent}`;
  const via = `mcp:${deps.agent}`;
  const L = () => deps.lib();

  const resolve = (ref: string): Item => {
    const link = /^\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/.exec(ref.trim());
    const clean = link ? link[1].trim() : ref.trim().replace(/^\[\[|\]\]$/g, '').replace(/^cabinet:\/\/item\//, '');
    const item = L().find(clean);
    if (!item) throw new Error(`No item matches "${ref}". Use search to find the right slug.`);
    return item;
  };

  /** An item in a list: what it is called, what it is to the owner and how far along. */
  const entry = (i: ItemSummary) => {
    const kinds = L().kinds();
    const fields = ownFields(i, kinds);
    return { ...brief(i), kind: kindIdOf(i, kinds), ...(Object.keys(fields).length && { fields }) };
  };

  /**
   * Words, filters or both. Words find archived items too, which say so; a list by filters alone leaves
   * them out, as the app's lists do, unless they are asked for.
   */
  const search = async (q: FindQuery, type: string | undefined, limit: number): Promise<{ hits: SearchHit[]; mode: string; total?: number }> => {
    const lib = L();
    const words = q.text.trim();
    const only = (key: string) => q.filters.filter((f) => f.key === key && !f.not).map((f) => f.value);
    const status = only('status');
    const fits = findTest(q, lib.kinds(), { tz: zoneOf(lib), pinned: lib.pinnedIds() });
    const unwanted = q.without.map(plainWords).filter(Boolean);
    const passes = (i: ItemSummary) => {
      if (i.type === 'collection' || !fits(words && !status.length && i.status === 'archived' ? { ...i, status: 'library' } : i)) return false;
      if (!unwanted.length) return true;
      const t = lib.index.textFor(i.id);
      const all = ` ${plainWords([t?.title, t?.why, t?.notes, t?.content, t?.tags].join(' '))}`;
      return !unwanted.some((w) => all.includes(` ${w}`));
    };
    const opts = { type, ...(status.length && { status }), tag: only('tag')[0] };
    if (!words) {
      const items = lib.index.list({ ...opts, sort: 'updated', limit: 100_000 }).items.filter(passes);
      return { mode: 'filters', total: items.length, hits: items.slice(0, limit).map((item) => ({ item, score: 0, field: 'title', snippet: item.excerpt ?? '' })) };
    }
    const narrowed = hasFilters(q) || unwanted.length > 0;
    // The words only look at what passes the filters, or the best ones could all be filtered out.
    const byWords = () => lib.index.search(words, { ...opts, limit, ...(narrowed && { ids: lib.index.list({ ...opts, limit: 1_000_000 }).items.filter(passes).map((i) => i.id) }) });
    if (!deps.search) return { mode: 'keyword', hits: byWords().filter((h) => passes(h.item)) };
    // Search by meaning looks at its best few, which may be just those: then the words have more.
    const r = await deps.search(words, { ...opts, limit: narrowed ? 400 : limit });
    const best = r.hits.filter((h) => passes(h.item));
    const more = narrowed && best.length < limit ? byWords().filter((h) => !best.some((x) => x.item.id === h.item.id)) : [];
    return { mode: r.mode, hits: [...best, ...more].slice(0, limit) };
  };

  /** What in a query doesn't exist. Otherwise a typo reads as "nothing saved". */
  const misread = (q: FindQuery, found: boolean): string | undefined => {
    const kinds = L().kinds();
    const notes = [...q.text.matchAll(/(?:^|\s)((\p{L}+):\S+)/gu)].flatMap(([, filter, key]) => {
      if (/^(kind|type|is)$/i.test(key)) return `${filter} names no kind, so it was looked for as words. Kinds: ${kinds.map((k) => k.id).join(', ')}.`;
      if (/^(has|no)$/i.test(key)) return `${filter} names nothing an item can have, so it was looked for as words. It can be: ${findChoices('has', kinds)!.map((c) => c.value).join(', ')}.`;
      return /^(made|created|on|changed|updated|edited)$/i.test(key) ? `${filter} names no date, so it was looked for as words. Write 2026-12-23, 2026-12, yesterday or last-week.` : [];
    });
    // A value that is no option can still be in a note, so it only matters when nothing was found.
    try {
      const named = q.filters.filter((f) => f.key === 'kind' && !f.not).map((f) => f.value);
      if (!found) checkFilters(ctx, named.length ? kinds.filter((k) => named.includes(k.id)) : kinds, Object.fromEntries(q.filters.filter((f) => f.starts).map((f) => [f.key, f.value])));
    } catch (e) {
      notes.push((e as Error).message);
    }
    return notes.join(' ') || undefined;
  };

  const guard = <A,>(fn: (args: A) => Promise<any> | any) => async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ConflictError) return fail(`Conflict: the item changed since you read it (current hash ${e.current.hash}). Call get_item again and retry with the new base_hash.`);
      if (e instanceof StaleError) return fail(`Conflict: ${e.message}. Nothing was changed. Call list_kinds or get_home again and retry with the new hash.`);
      return fail((e as Error).message);
    }
  };

  const ctx: ToolContext = { lib: L, author, resolve, guard, json, changed: (id) => deps.onChanged?.(id) };

  // ---------------------------------------------------------------- read tools

  server.registerTool(
    'get_profile',
    {
      title: "The owner's profile",
      description:
        'How the owner works and wants AI to work with them: a short Markdown profile (at most 1,500 bytes) with its version hash. Read it once at the start of a conversation if your client has not already given it to you. Returns empty text when the owner has not written one yet.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guard(async () => {
      const view = profileFor(L()).view();
      return json({
        text: view.injected,
        hash: view.hash,
        bytes: view.injectedBytes,
        ...(view.injected ? {} : { note: 'The owner has not written a profile yet.' }),
      });
    }),
  );

  server.registerTool(
    'search',
    {
      title: "Search what the user saved (Cabinet)",
      description:
        "Search the user's Cabinet: everything they saved (links, articles, YouTube videos with transcripts, PDFs, voice memos, thoughts, ideas, notes), by keywords and meaning. Use it whenever the user refers to something they saved, read, watched, listened to, wrote, thought about or is interested in (\"what was that video about sleep I saved?\", \"did I save anything on home-server backups?\", \"my ideas about X\"), before saying nothing was saved. Don't use it for general knowledge, coding or debugging questions that don't involve the user's own material. Each hit says where it matched (title, note, content, tag, PDF text, similar meaning); read one with get_item. Also lists by filters alone, last changed first: \"what am I working on\" is kind project, stage Active.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe('What to look for, in the words the owner would use. May hold filters: kind:project, stage:active, next:"call Sam" (any field), #tag, is:inbox, is:archived, is:pinned, has:tasks, no:tags, made:2026-12, changed:last-week. A - before a word or filter leaves it out'),
        kind: z.string().optional().describe('Only this kind, from list_kinds'),
        fields: z.record(z.string(), z.string()).optional().describe('Only items with these field values, such as {"stage":"Active"}'),
        tags: z.array(z.string()).optional().describe('Only items with all of these tags'),
        type: z.enum(FILTER_TYPES).optional().describe('Only what was saved as this: article, video, note…'),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(async (a: { query?: string; kind?: string; fields?: Record<string, string>; tags?: string[]; type?: string; limit?: number }) => {
      const lib = L();
      // The space says the last word is finished: an agent isn't typing.
      const q = parseFind(`${a.query ?? ''} `, lib.kinds(), todayOf(lib));
      const add = (key: string, value: string, label: string) => q.filters.push({ key, value, label, at: [0, 0] });
      const kind = a.kind === undefined ? undefined : findKind(lib, a.kind);
      if (kind) {
        q.filters = q.filters.filter((f) => f.not || (f.key !== 'kind' && f.key !== 'type'));
        add('kind', kind.id, kind.plural);
      }
      for (const t of (a.tags ?? []).map((x) => x.trim().replace(/^#/, '').toLowerCase()).filter(Boolean)) add('tag', t, `#${t}`);
      for (const [key, value] of Object.entries(checkFilters(ctx, kind ? [kind] : lib.kinds(), a.fields))) add(key, value, `${key}: ${value}`);
      if (!q.text.trim() && !hasFilters(q) && !q.without.length && !a.type) return fail('Give words to look for, or a kind, fields or tags to list by.');
      const r = await search(q, a.type, a.limit ?? 10);
      const note = misread(q, r.hits.length > 0);
      return json({
        mode: r.mode,
        ...(r.total !== undefined && { total: r.total }),
        // How the query was read, so a filter that was taken for a word (or the other way round) shows.
        ...((hasFilters(q) || q.without.length > 0) && { read_as: { ...(q.text && { words: q.text }), ...(q.without.length && { without: q.without }), ...(hasFilters(q) && { filters: q.filters.map((f) => f.label) }) } }),
        hits: r.hits.map((h) => ({ ...entry(h.item), ...(r.mode !== 'filters' && { matched: h.field }), snippet: h.snippet.replace(/[«»]/g, '') })),
        ...(note && { note }),
      });
    }),
  );

  server.registerTool(
    'get_item',
    {
      title: 'Read an item',
      description:
        'Read one item from the library by id, slug, title or [[link]], usually after search. Returns frontmatter (with Cabinet\'s summary and tags), the full Markdown body (extracted article text, transcript, the owner\'s notes), its hash (needed for update_note), its kind, fields and tasks, what it links to and what links to it.',
      inputSchema: { ref: z.string() },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ ref }: { ref: string }) => {
      const item = resolve(ref);
      const lib = L();
      return json({
        id: item.id,
        slug: item.slug,
        path: item.path,
        hash: item.hash,
        kind: kindIdOf(lib.index.getSummary(item.id)!, lib.kinds()),
        fields: L().index.getSummary(item.id)?.fields ?? fieldsOf(item.frontmatter),
        tasks: parseTasks(item.body, isSourceType(item.type)).map((t) => ({ task: t.text, done: t.done, ...(t.due && { due: t.due }) })),
        frontmatter: item.frontmatter,
        body: item.body,
        backlinks: lib.index
          .backlinks(item.id)
          .map((b) => ({ s: lib.index.getSummary(b.sourceId), b }))
          .filter((x) => x.s)
          .map(({ s, b }) => ({ ...brief(s!), kind: b.kind })),
        links: lib.index.outgoing(item.id).map((o) => ({ target: o.target, resolved: o.targetId ? lib.index.getSummary(o.targetId)?.slug : null, kind: o.kind })),
      });
    }),
  );

  server.registerTool(
    'list_recent',
    {
      title: 'Recent items',
      description: "What came into the owner's library lately, newest first. Use when the owner asks what they saved recently or wants to pick up something new. status 'inbox' is what they have not looked at yet.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional(),
        type: z.enum(FILTER_TYPES).optional(),
        kind: z.string().optional().describe('Only this kind, from list_kinds'),
        status: z.enum(['inbox', 'library', 'archived']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ limit, type, kind, status }: { limit?: number; type?: string; kind?: string; status?: Status }) =>
      json(
        L()
          .index.list({ limit: limit ?? 15, type, kind: kind === undefined ? undefined : kindMatch(findKind(L(), kind).id, L().kinds(), ITEM_TYPES), status, sort: 'created', excludeTypes: ['collection'] })
          .items.map(entry),
      ),
    ),
  );

  // ---------------------------------------------------------------- write tools

  server.registerTool(
    'capture',
    {
      title: 'Save to Cabinet',
      description:
        "Save a URL (article, video, PDF, image) or a piece of text or a quote into the owner's Cabinet, when the owner asks you to save, keep or bookmark something. It lands in their inbox; Cabinet fetches, summarizes, tags and links it in the background. Don't save things on your own initiative.",
      inputSchema: {
        url: z.string().optional(),
        text: z.string().optional(),
        kind: z.string().optional().describe('What it is to the owner, from list_kinds: idea, project, reading… Or quote or note, to save the text as one'),
        fields: FIELDS.describe(FIELDS_HELP),
        title: z.string().optional(),
        why: z.string().optional().describe('Optional: why the owner wanted it saved, in their words'),
        tags: z.array(z.string()).optional(),
        author: z.string().optional().describe('For quotes: who said it'),
      },
    },
    guard(async (a: { url?: string; text?: string; kind?: string; fields?: FieldsInput; title?: string; why?: string; tags?: string[]; author?: string }) => {
      if (!a.url && !a.text) return fail('Give a url or text.');
      const lib = L();
      const form = TEXT_FORMS.find((f) => f === a.kind);
      // The owner may have a kind of their own called "quote": then it is both.
      const named = form && !lib.kinds().some((k) => k.id === form && k.id !== NOTE_KIND) ? undefined : a.kind;
      const { kind, frontmatter } = newOfKind(ctx, { kind: named, fields: a.fields }, a.url ? 'link' : (form ?? 'text'));
      const wanted = Object.keys(frontmatter).length > 0;
      if (deps.capture) {
        const r = await deps.capture({ url: a.url, text: a.text, kind: form, title: a.title, why: a.why, tags: a.tags, author: a.author, via });
        if (r.duplicate && wanted) return json({ id: r.item.id, slug: r.item.slug, title: r.item.title, type: r.item.type, status: r.item.status, duplicate: true, note: 'This was saved before, so its kind and fields were left as they are. Change them with set_fields.' });
        const item = wanted ? lib.update(r.item.id, { frontmatter }, author) : r.item;
        return json({ id: item.id, slug: item.slug, title: item.title, type: item.type, ...(kind && { kind: kind.id }), status: item.status, duplicate: !!r.duplicate });
      }
      // Minimal fallback without the capture pipeline
      const item = lib.create({ type: a.url ? 'link' : (form ?? 'text'), title: a.title ?? (a.url || a.text!.slice(0, 60)), body: a.text ?? '', why: a.why, tags: a.tags, captured_via: via, frontmatter: { ...(a.url && { source: { url: a.url } }), ...frontmatter } as never }, author);
      return json({ id: item.id, slug: item.slug, title: item.title, ...(kind && { kind: kind.id }) });
    }),
  );

  server.registerTool(
    'create_note',
    {
      title: 'Write a note into Cabinet',
      description:
        "Write a new Markdown note into the owner's Cabinet when they ask you to write something there (a summary, a plan, research notes), or start a page of a kind: a project, an idea, a person. Use [[slug]] to link other items, [[Folder/Subfolder/]] to link a folder, $...$ or $$...$$ for equations, `- [ ] text due:2026-12-31` for tasks and `> [!green] Title` for a coloured block (`> [!green|half] Title` for two side by side).",
      inputSchema: {
        title: z.string(),
        body: z.string(),
        kind: z.string().optional().describe('From list_kinds: project, idea, person… It starts at the first stage unless fields say otherwise'),
        fields: FIELDS.describe(FIELDS_HELP),
        tags: z.array(z.string()).optional(),
        folder: z.string().optional().describe('Folder to put it in, such as "Econ 101/Week 1" (see list_notes). Created if missing. Leave out for the folder of its kind, or the top level.'),
      },
    },
    guard(async ({ title, body, kind: named, fields, tags, folder }: { title: string; body: string; kind?: string; fields?: FieldsInput; tags?: string[]; folder?: string }) => {
      const { kind, frontmatter } = newOfKind(ctx, { kind: named, fields }, 'note');
      const item = L().create({ type: 'note', title, body, tags, folder: folder ?? kind?.folder, captured_via: via, frontmatter: frontmatter as never }, author);
      deps.onChanged?.(item.id);
      const lib = L();
      return json({ id: item.id, slug: item.slug, path: item.path, hash: item.hash, ...(kind && { kind: kind.id }), unresolved_links: lib.index.outgoing(item.id).filter((o) => !o.targetId).map((o) => o.target) });
    }),
  );

  server.registerTool(
    'list_notes',
    {
      title: 'Note folders and notes',
      description: "The owner's note folders and the notes in each (title and slug), as in the Notes section. Use it to find where something belongs before create_note or move_note, or when the owner asks about a folder (\"my econ notes\"). Pass folder to see only that one and what is inside it.",
      inputSchema: { folder: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ folder }: { folder?: string }) => {
      const tree = L().notesTree();
      const want = (folder ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();
      const inside = (path: string) => !want || path.toLowerCase() === want || path.toLowerCase().startsWith(want + '/');
      const folders = (want ? tree.folders : ['', ...tree.folders]).filter(inside);
      if (want && !folders.length) return fail(`There is no folder called "${folder}". Folders: ${tree.folders.join(', ') || 'none yet'}.`);
      return json({ folders: folders.map((path) => ({ folder: path, notes: tree.notes.filter((n) => n.folder === path).map((n) => ({ title: n.title, slug: n.slug, updated: n.updated })) })) });
    }),
  );

  server.registerTool(
    'move_note',
    {
      title: 'Move a note to a folder',
      description: 'File a note in another folder when the owner asks. The folder is created if missing; an empty string is the top level. Links to the note keep working.',
      inputSchema: { ref: z.string(), folder: z.string() },
    },
    guard(async ({ ref, folder }: { ref: string; folder: string }) => {
      const moved = L().moveNote(resolve(ref).id, folder, author);
      return json({ id: moved.id, slug: moved.slug, path: moved.path, folder: folderOfPath(moved.path) });
    }),
  );

  server.registerTool(
    'update_note',
    {
      title: 'Update an item',
      description:
        'Change what an item says when the owner asks you to. Provide base_hash from get_item; if the file changed since, the update is refused so nothing is overwritten. `append` adds text to the end of the notes instead of replacing the body (base_hash optional). For only its kind, fields, tags or cover, use set_fields.',
      inputSchema: {
        ref: z.string(),
        base_hash: z.string().optional(),
        body: z.string().optional(),
        append: z.string().optional(),
        title: z.string().optional(),
        kind: z.string().optional(),
        fields: FIELDS,
        tags: z.array(z.string()).optional(),
        why: z.string().optional(),
      },
    },
    guard(async (a: { ref: string; base_hash?: string; body?: string; append?: string; title?: string; kind?: string; fields?: FieldsInput; tags?: string[]; why?: string }) => {
      const item = resolve(a.ref);
      if (a.body !== undefined && !a.base_hash) return fail('Replacing the body requires base_hash (from get_item). Use append to add text without it.');
      let body = a.body;
      if (a.append) {
        const base = body ?? item.body;
        const content = getSection(base, 'Content');
        if (content !== undefined && item.type !== 'note') {
          const idx = base.indexOf('## Content');
          body = base.slice(0, idx).replace(/\s+$/, '') + '\n\n' + a.append.trim() + '\n\n' + base.slice(idx);
        } else body = appended(base, a.append);
      }
      const { frontmatter, note } = changeOfKind(ctx, item, a);
      const fm: Record<string, unknown> = { ...frontmatter };
      if (a.title) fm.title = a.title;
      if (a.tags) fm.tags = a.tags;
      if (a.why !== undefined) fm.why = a.why;
      const updated = L().update(item.id, { body, frontmatter: fm, baseHash: a.base_hash ?? (a.append ? undefined : item.hash) }, author);
      deps.onChanged?.(updated.id);
      return json({ id: updated.id, slug: updated.slug, hash: updated.hash, ...(note && { note }) });
    }),
  );

  server.registerTool(
    'set_fields',
    {
      title: 'Set kind, fields, tags or cover',
      description:
        'Change what an item is and where it stands, without touching its text: its kind, its fields (stage, next, people…), its tags or its cover. Only what you give changes. When the owner says "park the lantern project" or "that\'s a class, not a note", this is the tool.',
      inputSchema: {
        ref: z.string().describe('id, slug, title or [[link]]'),
        kind: z.string().nullable().optional().describe('From list_kinds. null goes back to the usual one for what it is'),
        fields: FIELDS.describe(`${FIELDS_HELP}. null clears one`),
        tags: z.array(z.string()).optional().describe('All of its tags, in place of the ones it has'),
        cover: z.string().nullable().optional().describe('print:<name>, a web address, a path under attachments/, or none. null goes back to the usual one'),
        base_hash: z.string().optional().describe('`hash` from get_item: refuses the change if the item changed since'),
      },
    },
    guard(async (a: { ref: string; kind?: string | null; fields?: FieldsInput; tags?: string[]; cover?: string | null; base_hash?: string }) => {
      const item = resolve(a.ref);
      if (a.kind === undefined && !Object.keys(a.fields ?? {}).length && !a.tags && a.cover === undefined) return fail('Give a kind, fields, tags or a cover to set.');
      const { frontmatter, note } = changeOfKind(ctx, item, a);
      const fm: Record<string, unknown> = { ...frontmatter };
      if (a.tags) fm.tags = a.tags;
      if (a.cover !== undefined) fm.cover = a.cover === null || a.cover === 'none' ? a.cover : checkPicture(L(), a.cover);
      const updated = L().update(item.id, { frontmatter: fm, baseHash: a.base_hash }, author);
      deps.onChanged?.(updated.id);
      const now = L().index.getSummary(updated.id)!;
      return json({ id: now.id, slug: now.slug, title: now.title, hash: updated.hash, kind: kindIdOf(now, L().kinds()), fields: ownFields(now, L().kinds()), tags: now.tags, ...(now.cover && { cover: now.cover }), ...(note && { note }) });
    }),
  );

  server.registerTool(
    'link_items',
    {
      title: 'Link two items',
      description: 'Add a [[link]] from one item to another (in its Related list), with a short note on how they connect. Use when the owner asks you to connect things.',
      inputSchema: { from: z.string(), to: z.string(), note: z.string().optional() },
    },
    guard(async ({ from, to, note }: { from: string; to: string; note?: string }) => {
      const a = resolve(from);
      const b = resolve(to);
      const r = L().linkItems(a.id, b.id, author, note);
      return json({ from: r.slug, to: b.slug, linked: true });
    }),
  );

  server.registerTool(
    'delete_item',
    {
      title: 'Delete an item',
      description:
        "Delete one item (and its attached file) from the owner's Cabinet, only when the owner asks for that item to be deleted. To only take it off a canvas, use remove_from_canvas. Needs base_hash from get_item, so read it first and check it is the right one; refused if it changed since. Reports the canvases that still have a card for it and the items that still link to it. It stays recoverable from git history.",
      inputSchema: { ref: z.string().min(1).describe('id, slug, title or [[link]]'), base_hash: z.string().min(1).describe('`hash` from get_item') },
      annotations: { destructiveHint: true },
    },
    guard(async ({ ref, base_hash }: { ref: string; base_hash: string }) => {
      const lib = L();
      const { id } = resolve(ref);
      const read = () => {
        const item = lib.read(id);
        if (item.hash !== base_hash) throw new ConflictError(item);
        return item;
      };
      const found = read();
      const attachment = found.frontmatter.attachment;
      const files = [found.path];
      if (typeof attachment === 'string' && attachment.startsWith('attachments/') && existsSync(lib.abs(attachment))) files.push(attachment);
      await commitBeforeDelete(lib, files);
      const item = read(); // it may have changed while git ran
      const canvases = lib.canvases.forItem(item.path).map((c) => ({ canvas: c.slug, name: c.name, cards: c.nodeIds }));
      const linkedFrom = [...new Set(lib.index.backlinks(id).map((b) => b.sourceId))].flatMap((s) => (s === id ? [] : (lib.index.getSummary(s)?.slug ?? [])));
      lib.delete(id, author);
      await lib.git?.flush();
      return json({ deleted: true, id, slug: item.slug, title: item.title, path: item.path, still_on_canvases: canvases, still_linked_from: linkedFrom, note: DELETED_NOTE });
    }),
  );

  server.registerTool(
    'suggest_profile_edit',
    {
      title: "Suggest a change to the owner's profile",
      description:
        "Suggest one short addition to the owner's \"how I work\" profile when you learn something durable about how they want to be worked with: a standing preference, a correction they keep making, a rule they state (\"always show before/after screenshots for UI changes\"). The owner accepts, edits or dismisses it; you can't edit the profile. Not for facts about a single task, project details or anything you could look up. One sentence or two, in the owner's own terms.",
      inputSchema: {
        section: z
          .string()
          .describe("Profile section, e.g. 'Who I am', 'How I think and build', 'How I like documents and writing', 'How I like code and engineering', 'How I want AI to work with me'"),
        change: z.string().min(3).max(600).describe('The text to add to that section'),
        reason: z.string().min(3).describe('Why you think this is durable, briefly'),
        quote: z.string().optional().describe("The owner's own words that prompted it, if any"),
        thread_title: z.string().optional().describe('Title of the conversation this came from'),
      },
    },
    guard(async (a: { section: string; change: string; reason: string; quote?: string; thread_title?: string }) => {
      const s = profileFor(L()).suggest({
        section: a.section,
        change: a.change,
        reason: a.reason,
        quote: a.quote,
        agent: deps.agent,
        threadTitle: a.thread_title ?? deps.defaults?.threadTitle,
      });
      return json({ outcome: 'suggested', id: s.id, note: 'The owner will see this on their Profile page and accept or dismiss it.' });
    }),
  );

  registerKindTools(server, ctx);
  registerDayTools(server, ctx);
  registerHomeTools(server, ctx);
  registerCanvasTools(server, ctx);

  // ---------------------------------------------------------------- resources

  server.registerResource(
    'item',
    new ResourceTemplate('cabinet://item/{id}', {
      list: async () => ({
        resources: L()
          .index.list({ limit: 100, sort: 'updated' })
          .items.map((i) => ({ uri: `cabinet://item/${i.id}`, name: i.title, description: `${i.type}${i.why ? ': ' + i.why : ''}`, mimeType: 'text/markdown' })),
      }),
    }),
    { title: 'Cabinet item', description: 'An item from the library as Markdown (frontmatter + body).', mimeType: 'text/markdown' },
    async (uri, vars) => {
      const id = String(vars.id);
      const item = resolve(id);
      return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: L().rawText(item.id) }] };
    },
  );

  return server;
}
