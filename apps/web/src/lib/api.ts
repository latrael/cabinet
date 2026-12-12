import type { Item, ItemSummary, LinkKind, SearchHit } from '@cabinet/core/types';
import type { ProjectPreview, ProjectPreviewEntry } from '@cabinet/core/project';
import type { CanvasDetail, CanvasDocument, CanvasErrorCode, CanvasSummary, ItemCanvasRef } from '@cabinet/core/canvas';

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, data: any) {
    super(data?.message ?? `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers, body, credentials: 'same-origin' });
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && onUnauthorized) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data as T;
}

export interface Backlink {
  sourceId: string;
  kind: LinkKind;
  context?: string;
  section?: string;
  item: ItemSummary;
}
export interface OutLink {
  target: string;
  targetId: string | null;
  kind: LinkKind;
  alias?: string;
  context?: string;
  section?: string;
  item?: ItemSummary;
}
export interface Suggestion {
  id: string;
  itemId: string;
  kind: 'tags' | 'summary' | 'link' | 'related' | 'triage' | 'collection';
  payload: any;
  status: string;
  created: string;
  source: string;
  item?: ItemSummary;
}
export interface ItemDetail {
  item: Item;
  backlinks: Backlink[];
  outgoing: OutLink[];
  projects: Array<{ projectId: string; section?: string; context?: string; project: ItemSummary }>;
  suggestions: Suggestion[];
  duplicate?: boolean;
}
export interface RelatedHit {
  item: ItemSummary;
  score: number;
  reason: string;
}

export const fileUrl = (rel: string) => '/files/' + rel.split('/').map(encodeURIComponent).join('/');
export const thumbUrl = (src: string, w = 480) => `/thumbs?src=${encodeURIComponent(src)}&w=${w}`;

export type { Item, ItemSummary, SearchHit };

export async function saveItem(id: string, patch: { body?: string; frontmatter?: Record<string, unknown>; baseHash?: string; renameFile?: boolean }) {
  return api<ItemDetail>(`/api/items/${id}`, { method: 'PUT', json: patch });
}

export interface ProjectPreviewSheet extends ProjectPreviewEntry {
  /** Ready-to-use thumbnail URL for `cover`, when there is one. */
  thumb?: string;
}
export interface ProjectWithPreview extends ItemSummary {
  type: 'project';
  preview: Omit<ProjectPreview, 'entries'> & { entries: ProjectPreviewSheet[] };
}

/**
 * Projects with their folder-card / Continue-card preview in one request:
 * first material items, item count, checklist progress and next step.
 * Group by `projectStatus` (active / paused / done) on the client.
 */
export async function fetchProjectPreviews(opts: { sort?: 'created' | 'updated' | 'title'; order?: 'asc' | 'desc'; limit?: number; thumbWidth?: number } = {}) {
  const p = new URLSearchParams({ type: 'project', preview: '1', sort: opts.sort ?? 'updated', limit: String(opts.limit ?? 200) });
  if (opts.order) p.set('order', opts.order);
  const r = await api<{ items: Array<ItemSummary & { preview: ProjectPreview }>; total: number }>(`/api/items?${p}`);
  const w = opts.thumbWidth ?? 360;
  return {
    total: r.total,
    items: r.items.map(
      (i): ProjectWithPreview => ({
        ...i,
        type: 'project',
        preview: { ...i.preview, entries: i.preview.entries.map((e) => (e.cover ? { ...e, thumb: thumbUrl(e.cover, w) } : e)) },
      }),
    ),
  };
}

export const projectPreviewsQuery = {
  queryKey: ['items', 'projects', 'previews'],
  queryFn: () => fetchProjectPreviews(),
};

// ------------------------------------------------------------ canvases

export type {
  CanvasDetail,
  CanvasDocument,
  CanvasEdge,
  CanvasEventData,
  CanvasFileRef,
  CanvasItemRef,
  CanvasMissingRef,
  CanvasNode,
  CanvasPreview,
  CanvasSummary,
  ItemCanvasRef,
} from '@cabinet/core/canvas';

/** `PUT /api/canvases/:slug` response: the saved canvas plus edges the server dropped (their nodes were gone). */
export interface CanvasSaveResult extends CanvasDetail {
  droppedEdges: string[];
}

/**
 * Body of a `409` from `saveCanvas` (`ApiError.data`). `current` is the version on disk:
 * offer keep mine (save again with `current.hash` as `baseHash`), take disk, or duplicate.
 */
export interface CanvasConflict {
  error: 'conflict';
  message: string;
  current: CanvasDetail;
}

/** Body of a `400`/`413` for a document the server refused. Nothing was written. */
export interface CanvasRejection {
  error: 'invalid_canvas' | 'too_large';
  code: CanvasErrorCode;
  message: string;
  issues: string[];
}

const canvasUrl = (slug: string, suffix = '') => `/api/canvases/${encodeURIComponent(slug)}${suffix}`;

/** All canvases, sorted by name, with counts and a schematic preview. The first call on a new library creates "Main". */
export async function listCanvases(): Promise<CanvasSummary[]> {
  return (await api<{ canvases: CanvasSummary[] }>('/api/canvases')).canvases;
}

/** One canvas: the document, its `hash` (the `baseHash` for the next save) and the `items` map for its file nodes. */
export function getCanvas(slug: string): Promise<CanvasDetail> {
  return api<CanvasDetail>(canvasUrl(slug));
}

/** Create a canvas. The slug comes from the name and gets a suffix if it is taken. */
export function createCanvas(name: string, doc?: CanvasDocument): Promise<CanvasDetail> {
  return api<CanvasDetail>('/api/canvases', { method: 'POST', json: doc ? { name, doc } : { name } });
}

/**
 * Save the whole document. Pass the `hash` from the last load or save as `baseHash`.
 * Throws `ApiError` with status 409 and `data: CanvasConflict` if the file changed meanwhile
 * (see `isCanvasConflict`), or 400/413 with `data: CanvasRejection`.
 */
export function saveCanvas(slug: string, doc: CanvasDocument, baseHash: string | undefined): Promise<CanvasSaveResult> {
  return api<CanvasSaveResult>(canvasUrl(slug), { method: 'PUT', json: { doc, baseHash } });
}

/** Rename; the file moves, so use the returned `slug` from now on. */
export function renameCanvas(slug: string, name: string): Promise<CanvasDetail> {
  return api<CanvasDetail>(canvasUrl(slug, '/rename'), { method: 'POST', json: { name } });
}

/** Mirror the canvas's arrows between library items into the notes as `[[links]]`, or stop (#48). */
export function setCanvasLinkNotes(slug: string, on: boolean): Promise<CanvasDetail> {
  return api<CanvasDetail>(canvasUrl(slug, '/link-notes'), { method: 'POST', json: { on } });
}

/** Copy a canvas. The default name is "<name> copy". */
export function duplicateCanvas(slug: string, name?: string): Promise<CanvasDetail> {
  return api<CanvasDetail>(canvasUrl(slug, '/duplicate'), { method: 'POST', json: name ? { name } : {} });
}

/** Delete a canvas. It can be recovered from the library's git history. */
export async function deleteCanvas(slug: string): Promise<void> {
  await api(canvasUrl(slug), { method: 'DELETE' });
}

export function isCanvasConflict(e: unknown): e is ApiError & { data: CanvasConflict } {
  return e instanceof ApiError && e.status === 409 && e.data?.error === 'conflict' && !!e.data?.current;
}

/** The canvases that show an item (`id` or slug), sorted by name, with the ids of its cards on each. */
export async function itemCanvases(id: string): Promise<ItemCanvasRef[]> {
  return (await api<{ canvases: ItemCanvasRef[] }>(`/api/items/${encodeURIComponent(id)}/canvases`)).canvases;
}

/**
 * Query keys. `canvasKeys.list` and `canvasKeys.forItem` are refreshed by the global event stream. `canvasKeys.detail`
 * is not (like `item-edit`), so an open canvas with unsaved changes is never replaced behind
 * its back: the canvas page listens with `onCanvasEvent` and decides itself.
 */
export const canvasKeys = {
  list: ['canvases'] as const,
  detail: (slug: string) => ['canvas-edit', slug] as const,
  /** "On canvases" on an item page. */
  forItem: (id: string) => ['item-canvases', id] as const,
};

export const itemCanvasesQuery = (id: string) => ({
  queryKey: canvasKeys.forItem(id),
  queryFn: () => itemCanvases(id),
});

export const canvasesQuery = {
  queryKey: canvasKeys.list,
  queryFn: listCanvases,
};

export const canvasQuery = (slug: string) => ({
  queryKey: canvasKeys.detail(slug),
  queryFn: () => getCanvas(slug),
});
