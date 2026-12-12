import { Hono, type Context } from 'hono';
import { CanvasConflictError, CanvasNotFoundError, CanvasValidationError, MAX_CANVAS_BYTES, NotFoundError, type CanvasDocument } from '@cabinet/core';
import type { ServerContext, Vars } from './context.ts';

/** Room for `baseHash` and JSON wrapping around a document at the size limit. */
const MAX_BODY_BYTES = MAX_CANVAS_BYTES + 64 * 1024;

function errorResponse(c: Context, e: unknown) {
  if (e instanceof CanvasConflictError) return c.json({ error: 'conflict', message: e.message, current: e.current }, 409);
  if (e instanceof CanvasNotFoundError || e instanceof NotFoundError) return c.json({ error: 'not_found', message: e.message }, 404);
  if (e instanceof CanvasValidationError) {
    return c.json({ error: e.code === 'too_large' ? 'too_large' : 'invalid_canvas', code: e.code, message: e.message, issues: e.issues }, e.code === 'too_large' ? 413 : 400);
  }
  return c.json({ error: 'bad_request', message: e instanceof Error ? e.message : String(e) }, 400);
}

/** Read a JSON body, refusing bodies over the canvas size limit before parsing them. */
async function readJson<T>(c: Context, required = true): Promise<T> {
  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) throw new CanvasValidationError('too_large', `The request is ${(declared / 1024 / 1024).toFixed(1)} MB; a canvas can be at most ${MAX_CANVAS_BYTES / 1024 / 1024} MB`);
  const text = await c.req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new CanvasValidationError('too_large', `A canvas can be at most ${MAX_CANVAS_BYTES / 1024 / 1024} MB`);
  if (!text.trim()) {
    if (required) throw new CanvasValidationError('malformed_json', 'Expected a JSON body');
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new CanvasValidationError('malformed_json', `The request body is not valid JSON: ${(e as Error).message}`);
  }
}

function requireName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new CanvasValidationError('invalid', 'A canvas needs a name');
  if (v.length > 200) throw new CanvasValidationError('invalid', 'Canvas names can be at most 200 characters');
  return v;
}

/**
 * `/api/canvases`: named JSON Canvas files in `canvases/`. Same auth, author attribution and
 * conflict model as the item routes. See `CanvasStore` in @cabinet/core.
 */
export function canvasRoutes(ctx: ServerContext) {
  const r = new Hono<Vars>();

  r.get('/', (c) => {
    try {
      return c.json({ canvases: ctx.lib.canvases.list({ author: c.get('author') }) });
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.post('/', async (c) => {
    try {
      const b = await readJson<{ name?: unknown; doc?: unknown }>(c);
      const canvas = ctx.lib.canvases.create(requireName(b.name), c.get('author'), b.doc === undefined ? undefined : (b.doc as CanvasDocument));
      return c.json(canvas, 201);
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.get('/:slug', (c) => {
    try {
      return c.json(ctx.lib.canvases.get(c.req.param('slug')));
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.put('/:slug', async (c) => {
    try {
      const b = await readJson<{ doc?: unknown; baseHash?: unknown }>(c);
      if (b.doc === undefined) throw new CanvasValidationError('invalid', 'Expected { doc, baseHash }');
      if (b.baseHash !== undefined && typeof b.baseHash !== 'string') throw new CanvasValidationError('invalid', '"baseHash" must be a string');
      const { canvas, droppedEdges } = ctx.lib.canvases.save(c.req.param('slug'), b.doc, { baseHash: b.baseHash as string | undefined }, c.get('author'));
      return c.json({ ...canvas, droppedEdges });
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.post('/:slug/rename', async (c) => {
    try {
      const b = await readJson<{ name?: unknown }>(c);
      return c.json(ctx.lib.canvases.rename(c.req.param('slug'), requireName(b.name), c.get('author')));
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  /** Turn mirroring arrows between items into `[[links]]` in the notes on or off (#48). */
  r.post('/:slug/link-notes', async (c) => {
    try {
      const b = await readJson<{ on?: unknown }>(c);
      if (typeof b.on !== 'boolean') throw new CanvasValidationError('invalid', 'Expected { on: true | false }');
      return c.json(ctx.lib.canvases.setLinkNotes(c.req.param('slug'), b.on, c.get('author')));
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.post('/:slug/duplicate', async (c) => {
    try {
      const b = await readJson<{ name?: unknown }>(c, false);
      const name = b.name === undefined ? undefined : requireName(b.name);
      return c.json(ctx.lib.canvases.duplicate(c.req.param('slug'), c.get('author'), name), 201);
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  r.delete('/:slug', (c) => {
    try {
      ctx.lib.canvases.delete(c.req.param('slug'), c.get('author'));
      return c.json({ ok: true });
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  return r;
}
