import type { DragEvent } from 'react';
import type { ItemSummary } from './api.ts';

export const LIBRARY_ITEM_MIME = 'application/x-cabinet-library-item';

export type DraggedLibraryItem = Pick<ItemSummary, 'id' | 'title'>;

export function writeLibraryItemDrag(data: DataTransfer, { id, title }: DraggedLibraryItem) {
  data.effectAllowed = 'copy';
  data.setData(LIBRARY_ITEM_MIME, JSON.stringify({ id, title }));
}

export function readLibraryItemDrag(data: DataTransfer): DraggedLibraryItem | null {
  const payload = data.getData(LIBRARY_ITEM_MIME);
  if (!payload) return null;
  try {
    const item = JSON.parse(payload);
    if (typeof item?.id === 'string' && item.id.trim() && !/[\[\]|\r\n]/.test(item.id) && typeof item.title === 'string') {
      return { id: item.id, title: item.title };
    }
  } catch {
    // Other applications may supply unrecognized drag data.
  }
  return null;
}

/** Accept a library item drag over a drop target. Takes React or native drag events. */
export function acceptLibraryItemDrag(event: Pick<DragEvent, 'preventDefault'> & { dataTransfer: DataTransfer | null }): boolean {
  if (!event.dataTransfer?.types.includes(LIBRARY_ITEM_MIME)) return false;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  return true;
}
