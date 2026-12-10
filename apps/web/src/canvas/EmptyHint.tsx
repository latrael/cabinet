import { MOD } from '../lib/meta.ts';

/** The centred hint on an empty canvas (mockup 07). */
export function EmptyHint() {
  return (
    <div className="cv-empty" data-testid="canvas-empty">
      <h2 className="cv-empty-title">An empty canvas</h2>
      <p className="cv-empty-text">Lay out what you have saved and draw the connections between things. Nothing here changes the items themselves.</p>
      <ul className="cv-empty-list">
        <li>
          <kbd>L</kbd> Open the library and drag items in
        </li>
        <li>
          <kbd>N</kbd> Add a text card
        </li>
        <li>
          <kbd>{MOD === '⌘' ? '⌘ V' : 'Ctrl V'}</kbd> Paste a link to save it and place it here
        </li>
        <li>
          <kbd>Drop</kbd> a file or image anywhere on the canvas
        </li>
      </ul>
    </div>
  );
}
