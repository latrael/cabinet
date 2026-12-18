import { Link } from '@tanstack/react-router';
import type { ItemSummary } from '../lib/api.ts';
import { writeLibraryItemDrag } from '../lib/library-drag.ts';
import { host, relTime, TYPE_ICON } from '../lib/meta.ts';

/** A dense catalogue row for list views. */
export function ItemRow({ item, right, onClick, draggable }: { item: ItemSummary; right?: React.ReactNode; onClick?: () => void; draggable?: boolean }) {
  const Icon = TYPE_ICON[item.type];
  return (
    <div
      className="group flex items-center gap-3 border-b border-rule py-2.5 pr-2"
      data-item={item.slug}
      draggable={draggable}
      onDragStart={draggable ? (e) => writeLibraryItemDrag(e.dataTransfer, item) : undefined}
    >
      <Icon size={15} strokeWidth={1.7} className="shrink-0 text-faded" aria-hidden />
      <Link to="/item/$id" params={{ id: item.id }} className="min-w-0 flex-1" onClick={onClick} draggable={draggable ? false : undefined}>
        <div className="truncate font-serif text-[15.5px] text-ink">{item.title}</div>
        <div className="truncate text-[12.5px] text-faded">
          {item.why ?? item.excerpt ?? item.site ?? host(item.url) ?? ''}
        </div>
      </Link>
      <div className="hidden shrink-0 gap-1 md:flex">
        {item.tags.slice(0, 3).map((t) => (
          <span key={t} className="text-[11.5px] text-faded">
            #{t}
          </span>
        ))}
      </div>
      <span className="w-20 shrink-0 text-right text-[12px] text-faded">{relTime(item.created)}</span>
      {right}
    </div>
  );
}
