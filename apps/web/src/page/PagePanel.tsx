import type { Ref } from '@cabinet/core/layout';
import { useItem } from '../lib/useItem.ts';
import { useNoteActions } from '../notes/actions.ts';
import { NoteEditor, NotOpen } from '../notes/NoteView.tsx';
import { ItemView } from './ItemView.tsx';

/** A page beside the one in the main sheet. It is edited and saved the same way. */
export function PagePanel({ page }: { page: Ref }) {
  const id = page.slice('item:'.length);
  const it = useItem(id);
  const actions = useNoteActions();
  const item = it.data?.item;
  if (!item) return <NotOpen id={id} it={it} actions={actions} />;
  return item.type === 'note' ? <NoteEditor it={it} beside actions={actions} /> : <ItemView it={it} beside actions={actions} />;
}
