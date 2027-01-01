import { Link2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { DAY_KIND } from '@cabinet/core/kinds';
import { kindsQuery } from '../lib/base.ts';
import { useMake } from '../lib/go.tsx';
import { openCapture } from '../lib/store.ts';
import { Tile } from '../ui/ui.tsx';

/** With less than this in the library, Home says how to begin. */
const FEW = 4;

/** The first things to do in a library with next to nothing in it. It goes away by itself. */
export function Begin() {
  const make = useMake();
  const view = useQuery(kindsQuery).data;
  if (!view || Object.entries(view.counts).reduce((n, [id, c]) => (id === DAY_KIND ? n : n + c), 0) >= FEW) return null;
  return (
    <section className="hm-block" aria-labelledby="hm-begin">
      <header className="hm-head">
        <h2 id="hm-begin">A few ways to begin</h2>
      </header>
      {view.kinds
        .filter((k) => k.folder && k.id !== DAY_KIND)
        .slice(0, 2)
        .map((k) => (
          <button key={k.id} type="button" className="hm-row" onClick={() => void make(k.id)}>
            <Tile icon={k.icon} color={k.color} />
            <span className="ui-name">Write down {/^[aeiou]/i.test(k.name) ? 'an' : 'a'} {k.name.toLowerCase()}</span>
          </button>
        ))}
      <button type="button" className="hm-row" onClick={() => openCapture()}>
        <span className="ui-tile c-blue" aria-hidden>
          <Link2 strokeWidth={1.8} />
        </span>
        <span className="ui-name">Save a link, a picture or a file</span>
      </button>
    </section>
  );
}
