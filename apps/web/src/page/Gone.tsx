import { Button } from '../ui/ui.tsx';
import './page.css';

/** The page was deleted somewhere else, and there is text here that was never saved. */
export function Gone({ text, onKeep, onDiscard }: { text?: string; onKeep: () => void; onDiscard: () => void }) {
  return (
    <div className="pg-gone" role="alert" data-testid="note-gone">
      <p>This note was deleted somewhere else. What you typed since is still on this device.</p>
      <Button onClick={onKeep}>Save as a new note</Button>
      <Button onClick={onDiscard}>Discard</Button>
      {text && <pre>{text}</pre>}
    </div>
  );
}
