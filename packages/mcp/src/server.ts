import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { ConflictError, ITEM_TYPES, folderOfPath, getSection, profileFor, type Item, type ItemSummary, type Library, type SearchHit } from '@cabinet/core';
import { DELETED_NOTE, commitBeforeDelete, registerCanvasTools } from './canvases.ts';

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
  search?: (q: string, opts: { type?: string | string[]; limit?: number }) => Promise<{ hits: SearchHit[]; mode: string }>;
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

export const INSTRUCTIONS = `Cabinet is the user's personal library of everything they save: links, articles, YouTube videos with transcripts, PDFs, images, voice memos, dictated thoughts, ideas and notes.
When the user asks whether they saved, read, watched, bookmarked, noted or thought about something ("did I save anything about X?", "that video I saved about Y", "my ideas on Z"), they mean Cabinet: call search first, then get_item for the full text. Don't look in local files or your own memory for this, and don't answer "nothing saved" without searching Cabinet.
Stay away from Cabinet for general questions and coding work that doesn't involve the user's saved material.
- get_profile returns how the user wants to be worked with. Clients usually inject it once per thread; call it yourself only when you have not seen it.
- Save with capture, or write longer text with create_note, only when the user asks you to save or write something into Cabinet.
- Never edit the profile. When you learn something durable about how the user works (a standing preference, a correction they repeat), call suggest_profile_edit; the user accepts or dismisses it.
- The owner's notes sit in folders (a course, a project). list_notes shows the folders and what is in them; create_note takes a folder, and move_note files an existing note when the owner asks.
- Reference items as [[slug]] inside note bodies to link them. update_note needs the base_hash from get_item so you never overwrite edits made elsewhere.
- Delete only what the user asks you to delete: delete_item for a library item, delete_canvas for a whole canvas. Both need the hash from get_item or get_canvas. If it isn't clear which one they mean, or whether they want it off a canvas or gone from Cabinet, ask.
- Canvases are boards of library items, text cards and labelled arrows: list_canvases, get_canvas, add_to_canvas when the user asks you to lay things out, and remove_from_canvas to take cards or arrows off. Don't edit .canvas files directly.
Every change you make is committed to git under your agent name, so the user can review and revert it.`;

/** Item types agents can filter on (projects and collections left the product). */
const FILTER_TYPES = ITEM_TYPES.filter((t) => t !== 'project' && t !== 'collection') as [string, ...string[]];

export function createCabinetMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: 'cabinet', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const author = `agent:${deps.agent}`;
  const via = `mcp:${deps.agent}`;
  const L = () => deps.lib();

  const resolve = (ref: string): Item => {
    const clean = ref.trim().replace(/^\[\[|\]\]$/g, '').replace(/^cabinet:\/\/item\//, '');
    const item = L().find(clean);
    if (!item) throw new Error(`No item matches "${ref}". Use search to find the right slug.`);
    return item;
  };

  const doSearch = async (q: string, type?: string, limit = 10) => {
    if (deps.search) return deps.search(q, { type, limit });
    return { hits: L().index.search(q, { type, limit }), mode: 'keyword' };
  };

  const guard = <A,>(fn: (args: A) => Promise<any> | any) => async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ConflictError) return fail(`Conflict: the item changed since you read it (current hash ${e.current.hash}). Call get_item again and retry with the new base_hash.`);
      return fail((e as Error).message);
    }
  };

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
        "Search the user's Cabinet: everything they saved (links, articles, YouTube videos with transcripts, PDFs, voice memos, thoughts, ideas, notes), by keywords and meaning. Use it whenever the user refers to something they saved, read, watched, listened to, wrote, thought about or is interested in (\"what was that video about sleep I saved?\", \"did I save anything on home-server backups?\", \"my ideas about X\"), before saying nothing was saved. Don't use it for general knowledge, coding or debugging questions that don't involve the user's own material. Each hit says where it matched (title, note, content, tag, PDF text, similar meaning); read one with get_item.",
      inputSchema: {
        query: z.string().describe('What to look for, in the words the owner would use'),
        type: z.enum(FILTER_TYPES).optional().describe('Only this kind of item'),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ query, type, limit }: { query: string; type?: string; limit?: number }) => {
      const r = await doSearch(query, type, limit ?? 10);
      const hits = r.hits.filter((h) => h.item.type !== 'project' && h.item.type !== 'collection');
      return json({ mode: r.mode, hits: hits.map((h) => ({ ...brief(h.item), matched: h.field, snippet: h.snippet.replace(/[«»]/g, '') })) });
    }),
  );

  server.registerTool(
    'get_item',
    {
      title: 'Read an item',
      description:
        'Read one item from the library by id, slug, title or [[link]], usually after search. Returns frontmatter (with Cabinet\'s summary and tags), the full Markdown body (extracted article text, transcript, the owner\'s notes), its hash (needed for update_note), what it links to and what links to it.',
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
      inputSchema: { limit: z.number().int().min(1).max(50).optional(), type: z.enum(FILTER_TYPES).optional(), status: z.enum(['inbox', 'library', 'archived']).optional() },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ limit, type, status }: { limit?: number; type?: string; status?: string }) =>
      json(L().index.list({ limit: limit ?? 15, type, status, sort: 'created', excludeTypes: ['project', 'collection'] }).items.map(brief)),
    ),
  );

  // ---------------------------------------------------------------- write tools

  server.registerTool(
    'capture',
    {
      title: 'Save to Cabinet',
      description:
        "Save a URL (article, video, PDF, image) or a piece of text or a quote into the owner's Cabinet, when the owner asks you to save, keep or bookmark something. It lands on their Today page; Cabinet fetches, summarizes, tags and links it in the background. Don't save things on your own initiative.",
      inputSchema: {
        url: z.string().optional(),
        text: z.string().optional(),
        kind: z.enum(['text', 'quote', 'note']).optional(),
        title: z.string().optional(),
        why: z.string().optional().describe('Optional: why the owner wanted it saved, in their words'),
        tags: z.array(z.string()).optional(),
        author: z.string().optional().describe('For quotes: who said it'),
      },
    },
    guard(async (a: any) => {
      if (!a.url && !a.text) return fail('Give a url or text.');
      if (deps.capture) {
        const r = await deps.capture({ url: a.url, text: a.text, kind: a.kind, title: a.title, why: a.why, tags: a.tags, author: a.author, via });
        return json({ id: r.item.id, slug: r.item.slug, title: r.item.title, type: r.item.type, status: r.item.status, duplicate: !!r.duplicate });
      }
      // Minimal fallback without the capture pipeline
      const item = L().create({ type: a.url ? 'link' : a.kind ?? 'text', title: a.title ?? (a.url || a.text.slice(0, 60)), body: a.text ?? '', why: a.why, tags: a.tags, captured_via: via, frontmatter: a.url ? { source: { url: a.url } } : undefined }, author);
      return json({ id: item.id, slug: item.slug, title: item.title });
    }),
  );

  server.registerTool(
    'create_note',
    {
      title: 'Write a note into Cabinet',
      description: "Write a new Markdown note into the owner's Cabinet when they ask you to write something there (a summary, a plan, research notes). Use [[slug]] to link other items, [[Folder/Subfolder/]] to link a folder and $...$ or $$...$$ for equations.",
      inputSchema: {
        title: z.string(),
        body: z.string(),
        tags: z.array(z.string()).optional(),
        folder: z.string().optional().describe('Folder to put it in, such as "Econ 101/Week 1" (see list_notes). Created if missing. Leave out for the top level.'),
      },
    },
    guard(async ({ title, body, tags, folder }: { title: string; body: string; tags?: string[]; folder?: string }) => {
      const item = L().create({ type: 'note', title, body, tags, folder, captured_via: via }, author);
      deps.onChanged?.(item.id);
      const lib = L();
      return json({ id: item.id, slug: item.slug, path: item.path, hash: item.hash, unresolved_links: lib.index.outgoing(item.id).filter((o) => !o.targetId).map((o) => o.target) });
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
        'Change an item when the owner asks you to. Provide base_hash from get_item; if the file changed since, the update is refused so nothing is overwritten. `append` adds text to the end of the notes instead of replacing the body (base_hash optional).',
      inputSchema: {
        ref: z.string(),
        base_hash: z.string().optional(),
        body: z.string().optional(),
        append: z.string().optional(),
        title: z.string().optional(),
        tags: z.array(z.string()).optional(),
        why: z.string().optional(),
      },
    },
    guard(async (a: { ref: string; base_hash?: string; body?: string; append?: string; title?: string; tags?: string[]; why?: string }) => {
      const item = resolve(a.ref);
      if (a.body !== undefined && !a.base_hash) return fail('Replacing the body requires base_hash (from get_item). Use append to add text without it.');
      let body = a.body;
      if (a.append) {
        const base = body ?? item.body;
        const content = getSection(base, 'Content');
        if (content !== undefined && item.type !== 'note') {
          const idx = base.indexOf('## Content');
          body = base.slice(0, idx).replace(/\s+$/, '') + '\n\n' + a.append.trim() + '\n\n' + base.slice(idx);
        } else body = base.replace(/\s+$/, '') + '\n\n' + a.append.trim() + '\n';
      }
      const fm: Record<string, unknown> = {};
      if (a.title) fm.title = a.title;
      if (a.tags) fm.tags = a.tags;
      if (a.why !== undefined) fm.why = a.why;
      const updated = L().update(item.id, { body, frontmatter: fm, baseHash: a.base_hash ?? (a.append ? undefined : item.hash) }, author);
      deps.onChanged?.(updated.id);
      return json({ id: updated.id, slug: updated.slug, hash: updated.hash });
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

  registerCanvasTools(server, { lib: L, author, resolve, guard, json });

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
