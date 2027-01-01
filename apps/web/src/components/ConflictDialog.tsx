import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { afterDialog } from '../lib/focus.ts';
import { Button } from '../ui/ui.tsx';
import '../page/page.css';

/**
 * "This changed while you were editing": keep mine, take theirs, or save mine as a copy.
 * Used by the item editor (`useItem`) and the canvas page (`useCanvasAutosave`).
 */
export function ConflictDialog({
  conflict,
  onResolve,
  theirsLabel = 'Take the version on disk',
}: {
  conflict: { current: { title: string } } | null;
  onResolve: (c: 'mine' | 'disk' | 'copy') => void | Promise<void>;
  theirsLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const choose = async (c: 'mine' | 'disk' | 'copy') => {
    setBusy(true);
    try {
      await onResolve(c);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open={!!conflict}>
      <Dialog.Portal>
        <Dialog.Overlay className="pg-veil" />
        <Dialog.Content aria-describedby="conflict-desc" className="pg-dialog pg-ask" data-testid="conflict-dialog" onOpenAutoFocus={(e) => {
            // It can open in the middle of a sentence: with a button focused, the next space would press it.
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }} onCloseAutoFocus={afterDialog}>
          <Dialog.Title>This changed while you were editing</Dialog.Title>
          <p id="conflict-desc">
            “{conflict?.current.title}” was edited somewhere else (another editor, an agent, or a sync) after you opened it. Nothing has been overwritten. Choose which version to keep.
          </p>
          <div>
            <Button tone="dark" disabled={busy} onClick={() => void choose('mine')}>
              Keep mine
            </Button>
            <Button disabled={busy} onClick={() => void choose('disk')}>
              {theirsLabel}
            </Button>
            <Button disabled={busy} onClick={() => void choose('copy')}>
              Save mine as a copy
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
