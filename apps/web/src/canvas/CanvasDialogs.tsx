import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { canvasPath } from '@cabinet/core/canvas';
import { Button, IconButton } from '../ui/ui.tsx';
import { afterDialog } from '../lib/focus.ts';
import { setUi, toast, useUi, type CanvasDialog } from '../lib/store.ts';
import { useCanvasActions } from './actions.ts';
import { NEW_CANVAS_NAME } from './format.ts';
import './canvas-dialogs.css';

/** New, rename and delete dialogs for canvases. Opened with `openCanvasDialog` from anywhere. */
export function CanvasDialogs() {
  const dialog = useUi((s) => s.canvasDialog);
  const close = () => setUi({ canvasDialog: null });
  return (
    <Dialog.Root open={!!dialog} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="cv-dialog-overlay" />
        <Dialog.Content className="card cv-dialog" aria-describedby={dialog?.kind === 'delete' ? 'cv-delete-desc' : undefined} data-testid="canvas-dialog" onCloseAutoFocus={afterDialog}>
          {dialog && <Body key={JSON.stringify(dialog)} dialog={dialog} close={close} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ dialog, close }: { dialog: CanvasDialog; close: () => void }) {
  const actions = useCanvasActions();
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState(dialog.kind === 'new' ? NEW_CANVAS_NAME : dialog.kind === 'rename' ? dialog.name : '');
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      close();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong', { tone: 'error' });
      setBusy(false);
    }
  };

  if (dialog.kind === 'delete') {
    return (
      <>
        <Dialog.Title>Delete “{dialog.name}”?</Dialog.Title>
        <p id="cv-delete-desc" className="text-ink-soft">
          This removes <code className="text-[12.5px]">{canvasPath(dialog.slug)}</code> from your library. The items on it stay in your library, and the file can be restored from git history.
        </p>
        <div className="cv-dialog-actions">
          <Dialog.Close asChild>
            <Button>Cancel</Button>
          </Dialog.Close>
          <Button className="cv-dialog-danger" disabled={busy} autoFocus onClick={() => run(() => actions.remove(dialog.slug, { leave: dialog.leave }))}>
            Delete canvas
          </Button>
        </div>
      </>
    );
  }

  const title = dialog.kind === 'new' ? 'New canvas' : 'Rename canvas';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const name = value.trim();
        if (!name) return;
        void run(() => (dialog.kind === 'new' ? actions.create(name) : actions.rename(dialog.slug, name)));
      }}
    >
      <div className="cv-dialog-head">
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Close asChild>
          <IconButton icon={X} label="Close" />
        </Dialog.Close>
      </div>
      <label htmlFor="cv-dialog-name">Name</label>
      <input id="cv-dialog-name" className="field" autoFocus onFocus={(e) => e.currentTarget.select()} value={value} onChange={(e) => setValue(e.target.value)} maxLength={200} />
      <div className="cv-dialog-actions">
        <Dialog.Close asChild>
          <Button>Cancel</Button>
        </Dialog.Close>
        <Button type="submit" tone="dark" disabled={!value.trim() || busy}>
          {dialog.kind === 'new' ? 'Create canvas' : 'Rename'}
        </Button>
      </div>
    </form>
  );
}
