import { toast } from './store.ts';

/** The old way: the browser asks what to copy, and is told. */
function copyByEvent(text: string): boolean {
  let done = false;
  const give = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
    e.stopPropagation();
    done = true;
  };
  document.addEventListener('copy', give, true);
  try {
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', give, true);
  }
  return done;
}

/**
 * Copy text and say so. Browsers only have a clipboard on https and on this computer: on a phone that opens Cabinet by
 * its plain address it has to go the old way.
 */
export async function copyText(text: string, said = 'Copied'): Promise<void> {
  let done = false;
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      done = true;
    }
  } catch {
    /* not allowed here */
  }
  if (done || copyByEvent(text)) toast(said, { tone: 'ok' });
  else toast('Couldn’t copy that. Select the text and copy it by hand.', { tone: 'error' });
}
