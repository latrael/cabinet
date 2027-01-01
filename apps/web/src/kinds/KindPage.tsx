import { useParams } from '@tanstack/react-router';
import { useKinds, useOfKind } from '../lib/base.ts';
import { itemInfo } from '../lib/go.tsx';
import { RefRow } from '../ui/ui.tsx';

/** `/k/$kind`: everything of a kind. */
export function KindPage() {
  const { kind: id } = useParams({ from: '/k/$kind' });
  const kinds = useKinds();
  const kind = kinds.find((k) => k.id === id);
  const items = useOfKind(id);
  return (
    <div className="sh-scroll" data-scroll-restoration-id="kind">
      <div className="sh-page">
        <h1 className="page-title">{kind?.plural ?? id}</h1>
        {items?.map((i) => (
          <RefRow key={i.id} info={itemInfo(i, kinds)} className="flex items-center gap-2 py-1" />
        ))}
      </div>
    </div>
  );
}
