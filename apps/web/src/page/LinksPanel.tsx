import type { ReactNode } from 'react';
import { useHereItem } from '../shell/here.ts';
import { Empty } from '../ui/ui.tsx';
import { linksFrom, useLinks, useLinksHere, useRelated } from './links.ts';
import { LinksFrom, LinksHere, MightBelong } from './Links.tsx';

/** What links to the page in the main sheet, what it links to, and what might belong with it. */
export function LinksPanel() {
  const item = useHereItem();
  if (!item) return <Empty title="No page to look at">Open a note, a project or something you saved, and everything that links to it shows here.</Empty>;
  return <Lists key={item.id} id={item.id} />;
}

function Lists({ id }: { id: string }) {
  const d = useLinks(id);
  const part = (title: string, count: number | undefined, list: ReactNode) => (
    <section aria-label={title}>
      <h3>
        {title}
        {!!count && <small>{count}</small>}
      </h3>
      {list}
    </section>
  );
  return (
    <div className="pg-panel" data-testid="links-panel">
      {part('Links here', useLinksHere(id)?.length, <LinksHere id={id} />)}
      {part('Might belong together', useRelated(id)?.length, <MightBelong id={id} limit={12} />)}
      {part('Links from here', d && linksFrom(d.outgoing, d.item.id).length, <LinksFrom id={id} />)}
    </div>
  );
}
