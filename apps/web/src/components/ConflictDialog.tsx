import { useState } from 'react';
import { Dialog } from 'radix-ui';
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
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[rgba(0,0,0,0.3)]" />
        <Dialog.Content aria-describedby="conflict-desc" className="fixed top-[20vh] left-1/2 z-50 w-[min(480px,94vw)] -translate-x-1/2 border border-rule-strong bg-card p-6 shadow-[var(--shadow-sheet)]" data-testid="conflict-dialog">
          <Dialog.Title className="font-serif text-[20px]">This changed while you were editing</Dialog.Title>
          <p id="conflict-desc" className="mt-2 text-[14px] text-ink-soft">
            “{conflict?.current.title}” was edited somewhere else (another editor, an agent, or a sync) after you opened it. Nothing has been overwritten. Choose which version to keep.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button className="btn btn-primary justify-center" disabled={busy} onClick={() => void choose('mine')}>
              Keep mine
            </button>
            <button className="btn justify-center" disabled={busy} onClick={() => void choose('disk')}>
              {theirsLabel}
            </button>
            <button className="btn justify-center" disabled={busy} onClick={() => void choose('copy')}>
              Save mine as a copy
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
