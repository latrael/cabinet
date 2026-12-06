import type { Item, ItemSummary, LinkKind, SearchHit } from '@cabinet/core/types';
import type { ProjectPreview, ProjectPreviewEntry } from '@cabinet/core/project';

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
