import { useHereItem } from '../shell/here.ts';

/** What links to the page in the main sheet, and what might belong with it. */
export function LinksPanel() {
  return <p className="ui-muted">{useHereItem()?.title ?? 'Open a page to see what links to it.'}</p>;
}
