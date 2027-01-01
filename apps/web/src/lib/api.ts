import type { Item, ItemSummary, LinkKind, SearchHit } from '@cabinet/core/types';
import type { CanvasDetail, CanvasDocument, CanvasErrorCode, CanvasSummary, ItemCanvasRef } from '@cabinet/core/canvas';
import type { TidyPlan } from '@cabinet/core/canvas-tidy';
import { isLeaving } from './leaving.ts';

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, data: any) {
    super(data?.message ?? `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
}

/** The server understood the request and said no, so sending it again won't help. */
export const refused = (e: unknown): e is ApiError => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

/** What is sent while the page is being closed has to outlive it. Browsers only allow that for what is small. */
const outlives = (body: RequestInit['body']) => isLeaving() && typeof body === 'string' && new Blob([body]).size < 60_000;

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
  const res = await fetch(path, { keepalive: outlives(body), ...init, headers, body, credentials: 'same-origin' });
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

/**
 * A tidy layout for the document the page has open (unsaved edits included). Nothing is saved:
 * apply the plan with `applyTidyPlan`. `meaning` is true when cards with no arrows were placed
 * with the embedding model.
 */
export function tidyCanvasLayout(slug: string, doc: CanvasDocument): Promise<{ plan: TidyPlan; meaning: boolean }> {
  return api<{ plan: TidyPlan; meaning: boolean }>(canvasUrl(slug, '/tidy'), { method: 'POST', json: { doc } });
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

// ------------------------------------------------------------ today

/** An item as Today shows it. `capturedVia` is read when the server sends it. */
export type TodayItemSummary = ItemSummary & { capturedVia?: string; captured_via?: string };

export interface TodayItem {
  item: TodayItemSummary;
  summary?: string;
  connections: Array<{ item: ItemSummary; reason?: string }>;
}
export interface PastItem {
  item: ItemSummary;
  summary?: string;
  because: { id: string; title: string };
  reason: string;
}
export interface TodayView {
  since: string | null;
  inboxCount: number;
  items: TodayItem[];
  past: PastItem[];
  sources: Record<string, number>;
  lastCapture: string | null;
  pending: number;
}

export const todayQuery = {
  queryKey: ['today'] as const,
  queryFn: () => api<TodayView>('/api/today'),
};

/** Keep (`library`), archive, or put back in the inbox. */
export function setItemStatus(id: string, status: 'inbox' | 'library' | 'archived') {
  return api<ItemDetail>(`/api/items/${encodeURIComponent(id)}/status`, { method: 'POST', json: { status } });
}

/** Today was looked at: the next "since" starts now. */
export function markTodaySeen() {
  return api<{ ok: true }>('/api/today/seen', { method: 'POST', json: {} });
}

// ------------------------------------------------------------ profile

export interface ProfileView {
  exists: boolean;
  text: string;
  hash: string;
  injected: string;
  injectedBytes: number;
  cap: number;
  words: number;
  truncated: boolean;
}
export interface ProfileSuggestion {
  id: string;
  section: string;
  change: string;
  reason: string;
  quote?: string;
  agent: string;
  threadTitle?: string;
  created: string;
  status: 'pending' | 'accepted' | 'dismissed';
}

export const profileKeys = {
  profile: ['profile'] as const,
  suggestions: ['profile', 'suggestions'] as const,
};

export const profileQuery = {
  queryKey: profileKeys.profile,
  queryFn: () => api<ProfileView>('/api/profile'),
};
export const profileSuggestionsQuery = {
  queryKey: profileKeys.suggestions,
  queryFn: async () => (await api<{ suggestions: ProfileSuggestion[] }>('/api/profile/suggestions')).suggestions,
};

/** Save the profile. Throws `ApiError` 409 (`data.current`) when `baseHash` is stale. */
export function saveProfile(text: string, baseHash?: string) {
  return api<ProfileView>('/api/profile', { method: 'PUT', json: { text, baseHash } });
}
export function acceptProfileSuggestion(id: string, change?: string) {
  return api<ProfileView>(`/api/profile/suggestions/${encodeURIComponent(id)}/accept`, { method: 'POST', json: change === undefined ? {} : { change } });
}
export function dismissProfileSuggestion(id: string) {
  return api<{ ok: true }>(`/api/profile/suggestions/${encodeURIComponent(id)}/dismiss`, { method: 'POST', json: {} });
}
