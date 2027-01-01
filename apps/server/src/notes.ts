import { Hono, type Context } from 'hono';
import { ConflictError, groupField, NOTE_KIND, folderKey, folderOfPath, isFolderTarget, folderFromTarget, NotFoundError, parentFolder, type ItemSummary } from '@cabinet/core';
import { itemDetail } from './app.ts';
import type { ServerContext, Vars } from './context.ts';

/** Attachments are committed to the library's git history and copied by every backup, so huge files are refused. */
export const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;

export type ResolvedRef = { kind: 'item'; item: ItemSummary } | { kind: 'folder'; path: string } | null;

function failed(c: Context, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof ConflictError) return c.json({ error: 'conflict', message, current: e.current }, 409);
  return c.json({ error: e instanceof NotFoundError ? 'not_found' : 'bad_request', message }, e instanceof NotFoundError ? 404 : 400);
}

/** The Notes section: the folder tree, folders, moving notes, files dropped into a note and link lookups. */
export function notesRoutes(ctx: ServerContext) {
  const app = new Hono<Vars>();

  app.get('/', (c) => c.json(ctx.lib.notesTree()));

  app.post('/', async (c) => {
    try {
      const b = await c.req.json<{ title?: string; folder?: string; body?: string; tags?: string[]; kind?: string; fields?: Record<string, unknown> }>();
      const author = c.get('author');
      const kind = b.kind ? ctx.lib.kinds().find((k) => k.id === b.kind) : undefined;
      if (b.kind && !kind) throw new Error(`There is no kind called “${b.kind}”`);
      // A new project starts out active: the first of the choices it is grouped by.
      const group = groupField(kind);
      const first = group?.options?.[0] ? { [group.id]: group.options[0].name } : {};
      const frontmatter = { ...(kind && kind.id !== NOTE_KIND && { kind: kind.id, ...first }), ...b.fields } as never;
      const item = ctx.lib.create({ type: 'note', title: b.title, folder: b.folder ?? kind?.folder, body: b.body ?? '', tags: b.tags, frontmatter }, author);
      ctx.ai?.onItemChanged(item.id, author);
      return c.json(itemDetail(ctx, item), 201);
    } catch (e) {
      return failed(c, e);
    }
  });

  app.post('/:id/move', async (c) => {
    try {
      const { folder } = await c.req.json<{ folder?: string }>();
      return c.json(itemDetail(ctx, ctx.lib.moveNote(c.req.param('id'), folder ?? '', c.get('author'))));
    } catch (e) {
      return failed(c, e);
    }
  });

  /** One folder: the notes right inside it, its subfolders and what links to it with `[[folder/]]`. */
  app.get('/folder', (c) => {
    const path = folderFromTarget(c.req.query('path') ?? '');
    const all = ctx.lib.noteFolders();
    const found = path ? (all.find((f) => f === path) ?? all.find((f) => folderKey(f) === folderKey(path))) : '';
    if (found === undefined) return c.json({ error: 'not_found', message: `There is no folder called “${path}”` }, 404);
    const notes = ctx.lib.index
      .list({ type: 'note', status: ['inbox', 'library'], limit: 100_000, sort: 'updated' })
      .items.filter((i) => folderOfPath(i.path) === found);
    const backlinks = found ? ctx.lib.index.getSummaries(ctx.lib.index.sourcesLinking(folderKey(found))) : [];
    return c.json({ path: found, folders: all.filter((f) => parentFolder(f) === found), notes, backlinks, contents: found ? ctx.lib.folderContents(found) : null });
  });

  app.post('/folders', async (c) => {
    try {
      const { path } = await c.req.json<{ path: string }>();
      return c.json({ path: ctx.lib.createFolder(path, c.get('author')) }, 201);
    } catch (e) {
      return failed(c, e);
    }
  });

  app.put('/folders', async (c) => {
    try {
      const { from, to } = await c.req.json<{ from: string; to: string }>();
      return c.json({ path: ctx.lib.renameFolder(from, to, c.get('author')) });
    } catch (e) {
      return failed(c, e);
    }
  });

  app.delete('/folders', async (c) => {
    try {
      return c.json(await ctx.lib.deleteFolder(c.req.query('path') ?? '', c.get('author')));
    } catch (e) {
      return failed(c, e);
    }
  });

  /** A picture, video, recording or any other file dropped into a note. The note embeds it with `![[path]]`. */
  app.post('/attachments', async (c) => {
    try {
      const tooBig = { error: 'too_large', message: 'Files over 200 MB don’t fit in Cabinet. Link to it instead.' };
      if (Number(c.req.header('content-length') ?? 0) > MAX_ATTACHMENT_BYTES + 64 * 1024) return c.json(tooBig, 413);
      const { file } = await c.req.parseBody();
      if (!file || typeof file === 'string') throw new Error('No file');
      if (file.size > MAX_ATTACHMENT_BYTES) return c.json(tooBig, 413);
      const path = ctx.lib.saveAttachment(new Uint8Array(await file.arrayBuffer()), file.name || 'file', c.get('author'));
      return c.json({ path, name: file.name }, 201);
    } catch (e) {
      return failed(c, e);
    }
  });

  /** What each `[[target]]` points at, in one request: an item, a folder or nothing yet. */
  app.post('/resolve', async (c) => {
    try {
      const { refs } = await c.req.json<{ refs: string[] }>();
      if (!Array.isArray(refs)) throw new Error('refs must be a list');
      const folders = refs.some((r) => isFolderTarget(String(r))) ? ctx.lib.noteFolders() : [];
      const out: Record<string, ResolvedRef> = {};
      for (const ref of refs.slice(0, 500).map(String)) {
        if (isFolderTarget(ref)) {
          const path = folders.find((f) => folderKey(f) === folderKey(ref));
          out[ref] = path ? { kind: 'folder', path } : null;
        } else {
          const id = ctx.lib.resolveLink(ref);
          const item = id ? ctx.lib.index.getSummary(id) : undefined;
          out[ref] = item ? { kind: 'item', item } : null;
        }
      }
      return c.json({ refs: out });
    } catch (e) {
      return failed(c, e);
    }
  });

  return app;
}
