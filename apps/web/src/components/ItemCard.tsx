import type { ItemSummary } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { host, relTime } from '../lib/meta.ts';
import { RightClick } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Face, Tag } from '../ui/ui.tsx';

/** One item on a line: its face, name, what it is about, tags and when it was saved. */
export function ItemRow({ item }: { item: ItemSummary }) {
  const info = itemInfo(item, useKinds());
  const menu = useRefMenu()(info);
  const about = item.why ?? item.excerpt ?? item.site ?? host(item.url);
  return (
    <RightClick entries={menu}>
      <div className="library-row" data-item={item.slug}>
        <RefLink to={info.ref} item={item}>
          <Face info={info} size="lg" />
          <span className="library-row-text">
            <b>{item.title}</b>
            {about && <span>{about}</span>}
          </span>
          {item.tags.length > 0 && (
            <span className="library-row-tags">
              {item.tags.slice(0, 3).map((t) => (
                <Tag key={t} tag={t} plain />
              ))}
            </span>
          )}
          <time dateTime={item.created}>{relTime(item.created)}</time>
        </RefLink>
      </div>
    </RightClick>
  );
}
