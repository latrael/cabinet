import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, X } from 'lucide-react';
import { kindIdOf, NOTE_KIND, type Kind } from '@cabinet/core/kinds';
import { folderOfPath } from '@cabinet/core/notes';
import type { ItemSummary } from '@cabinet/core/types';
import { assignKind, refuseKind, suggestedQuery } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { toast } from '../lib/store.ts';
import { Button, Check, IconButton, Tile } from '../ui/ui.tsx';
import { aName } from './list.ts';

/** How many show before "Show all". */
const CAP = 12;

/** Items that look like they are of this kind but don't say so: one quiet line, which opens to go through them. */
export function Suggested({ kind, kinds }: { kind: Kind; kinds: Kind[] }) {
  const qc = useQueryClient();
  const query = suggestedQuery(kind.id);
  const items = useQuery(query).data ?? [];
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The ones unticked. Everything starts ticked: most guesses are right. */
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  if (!items.length) return null;

  const one = items.length === 1;
  const thing = items.every((i) => kindIdOf(i, kinds) === NOTE_KIND) ? (one ? 'note' : 'notes') : one ? 'thing' : 'things';
  const picked = items.filter((i) => !off.has(i.id));
  const plural = kind.plural.toLowerCase();
  const toggle = (id: string, on: boolean) => {
    const next = new Set(off);
    if (on) next.delete(id);
    else next.add(id);
    setOff(next);
  };

  const answer = async (list: ItemSummary[], yes: boolean) => {
    const ids = list.map((i) => i.id);
    setBusy(true);
    try {
      await (yes ? assignKind(ids, kind.id) : refuseKind(ids));
      qc.setQueryData<ItemSummary[]>(query.queryKey, (l) => l?.filter((i) => !ids.includes(i.id)));
      const what = ids.length === 1 ? `“${list[0].title}” is ${aName(kind)} now` : `${ids.length} ${thing} are ${plural} now`;
      if (yes) toast(what, { tone: 'ok', ms: 8000, action: { label: 'Undo', run: () => void assignKind(ids, null).catch((e: Error) => toast(e.message, { tone: 'error' })) } });
    } catch (e) {
      toast(`Couldn’t save that: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
    }
    setBusy(false);
  };

  return (
    <section className={`kd-hint c-${kind.color}`} data-open={open || undefined} aria-label={`Maybe ${plural}`} data-testid="suggested">
      <button type="button" className="kd-hint-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Tile icon={kind.icon} color={kind.color} />
        <span>
          {items.length} {thing} {one ? `looks like ${aName(kind)}` : `look like ${plural}`}
        </span>
        <small>{open ? 'Close' : one ? 'Have a look' : 'Go through them'}</small>
        <ChevronDown strokeWidth={1.8} aria-hidden />
      </button>
      {open && (
        <>
          <ul>
            {(all ? items : items.slice(0, CAP)).map((i) => (
              <li key={i.id} data-off={off.has(i.id) || undefined}>
                <Check on={!off.has(i.id)} label={i.title} onChange={(on) => toggle(i.id, on)} />
                {/* Beside, so going through them goes on. */}
                <RefLink to={itemInfo(i, kinds).ref} item={i} how="beside" title="Open beside">
                  {i.title}
                </RefLink>
                <span>{i.excerpt}</span>
                <small>{folderOfPath(i.path)}</small>
                <IconButton icon={X} label={`“${i.title}” is not ${aName(kind)}`} title={`Not ${aName(kind)}`} disabled={busy} onClick={() => void answer([i], false)} />
              </li>
            ))}
          </ul>
          <footer>
            {items.length > CAP && !all && (
              <button type="button" className="kd-quiet" onClick={() => setAll(true)}>
                Show all {items.length}
              </button>
            )}
            <button type="button" className="kd-quiet" onClick={() => setOff(picked.length ? new Set(items.map((i) => i.id)) : new Set())}>
              {picked.length ? 'Pick none' : 'Pick all'}
            </button>
            <span>
              {picked.length} of {items.length} picked
            </span>
            <Button disabled={busy || !picked.length} onClick={() => void answer(picked, false)} title="Don’t ask about these again">
              No
            </Button>
            <Button disabled={busy || !picked.length} onClick={() => void answer(picked, true)}>
              {picked.length === 1 ? `Make it ${aName(kind)}` : `Make them ${plural}`}
            </Button>
          </footer>
        </>
      )}
    </section>
  );
}
