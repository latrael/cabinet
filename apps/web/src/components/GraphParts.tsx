// What goes with a drawn graph: the card of the dot that is picked, and its dots as a list, for the keyboard.
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ItemSummary } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { Menu } from '../ui/menus.tsx';
import { Tile } from '../ui/ui.tsx';
import './graph.css';

export function GraphPick({ item, children }: { item: ItemSummary; children?: ReactNode }) {
  const info = itemInfo(item, useKinds());
  return (
    <div className="ui-card gr-pick" data-testid="graph-pick">
      <span className="gr-line">
        <Tile icon={info.icon} color={info.color} />
        {info.kind!.name}
      </span>
      <h2>{item.title}</h2>
      {item.excerpt && <p>{item.excerpt}</p>}
      <div className="gr-acts">
        <RefLink to={info.ref} item={item} className="ui-button">
          Open
        </RefLink>
        {children}
      </div>
    </div>
  );
}

/** "18 items": every dot by name. */
export function GraphItems({ nodes, of, onPick }: { nodes: ItemSummary[]; of?: number; onPick: (id: string) => void }) {
  const kinds = useKinds();
  const sorted = [...nodes].sort((a, b) => a.title.localeCompare(b.title));
  /** Two with the same name are told apart by a number. */
  const seen = new Map<string, number>();
  const label = (title: string) => {
    const n = (seen.get(title) ?? 0) + 1;
    seen.set(title, n);
    return n > 1 ? `${title} (${n})` : title;
  };
  return (
    <Menu
      entries={sorted.map((n) => {
        const info = itemInfo(n, kinds);
        return { label: label(info.title), face: <Tile icon={info.icon} color={info.color} />, run: () => onPick(n.id) };
      })}
    >
      <button type="button" className="gr-items">
        {of !== undefined && of > nodes.length ? `${nodes.length} of ${of} items` : nodes.length === 1 ? '1 item' : `${nodes.length} items`}
        <ChevronDown aria-hidden />
      </button>
    </Menu>
  );
}
