import { useHereItem } from '../shell/here.ts';

/** What the page in the main sheet is connected to, drawn. */
export function GraphPanel() {
  return <p className="ui-muted">{useHereItem()?.title ?? 'Open a page to see its connections.'}</p>;
}
