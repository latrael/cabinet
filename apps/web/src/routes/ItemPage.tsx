import { useEffect } from 'react';
import { useNavigate, useParams, useRouter, useRouterState } from '@tanstack/react-router';
import { getUi } from '../lib/store.ts';
import { useItem } from '../lib/useItem.ts';
import { useNoteActions } from '../notes/actions.ts';
import { NoteEditor, NotOpen } from '../notes/NoteView.tsx';
import { ItemView } from '../page/ItemView.tsx';

/** Something saved, in the main sheet. */
export function ItemPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <Opened key={id} id={id} />;
}

function Opened({ id }: { id: string }) {
  const it = useItem(id);
  const router = useRouter();
  const actions = useNoteActions();
  const fromBoard = useRouterState({ select: (state) => (state.location.state as { cabinetBoard?: string }).cabinetBoard });
  // Opened from a canvas: Esc goes back to it, like Back, at the same view.
  const fromCanvas = useRouterState({ select: (state) => (state.location.state as { cabinetCanvas?: string }).cabinetCanvas });
  useEffect(() => {
    if (!fromCanvas && (!fromBoard || fromBoard === id)) return;
    const escape = (event: KeyboardEvent) => {
      const { capture, palette } = getUi();
      if (event.key !== 'Escape' || event.defaultPrevented || capture || palette || document.querySelector('[role="dialog"], [role="menu"]')) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      router.history.back();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [fromBoard, fromCanvas, id, router]);
  const item = it.data?.item;
  // Notes have their own address. One opened from a canvas stays here, so Esc goes back to the canvas.
  const toNotes = item?.type === 'note' && !fromCanvas && !fromBoard ? item.id : null;
  const navigate = useNavigate();
  useEffect(() => {
    if (toNotes) void navigate({ to: '/notes/$id', params: { id: toNotes }, replace: true });
  }, [navigate, toNotes]);
  if (toNotes) return null;
  if (!item) return <NotOpen id={id} it={it} actions={actions} />;
  if (item.type === 'note') return <NoteEditor key={item.id} it={it} restore actions={actions} />;
  return <ItemView key={item.id} it={it} edit={new URLSearchParams(location.search).has('edit')} actions={actions} />;
}
