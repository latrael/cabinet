import type { NotesTree } from '@cabinet/core/notes';
import { api, type ItemDetail, type ItemSummary } from '../lib/api.ts';

export interface FolderDetail {
  path: string;
  folders: string[];
  notes: ItemSummary[];
  backlinks: ItemSummary[];
  /** Everything deleting the folder would take, in folders inside it too. */
  contents: { notes: number; archived: number; files: number } | null;
}

export const notesKeys = {
  tree: ['notes'] as const,
  folder: (path: string) => ['notes', 'folder', path] as const,
};

export const notesQuery = { queryKey: notesKeys.tree, queryFn: () => api<NotesTree>('/api/notes') };

export const folderQuery = (path: string) => ({
  queryKey: notesKeys.folder(path),
  queryFn: () => api<FolderDetail>(`/api/notes/folder?path=${encodeURIComponent(path)}`),
});

export const createNote = (input: { title?: string; folder?: string; body?: string; tags?: string[] }) => api<ItemDetail>('/api/notes', { method: 'POST', json: input });
export const moveNote = (id: string, folder: string) => api<ItemDetail>(`/api/notes/${encodeURIComponent(id)}/move`, { method: 'POST', json: { folder } });
export const createFolder = (path: string) => api<{ path: string }>('/api/notes/folders', { method: 'POST', json: { path } });
export const renameFolder = (from: string, to: string) => api<{ path: string }>('/api/notes/folders', { method: 'PUT', json: { from, to } });
export const deleteFolder = (path: string) => api<{ deleted: number }>(`/api/notes/folders?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
