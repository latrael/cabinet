import { useEffect, useId, useRef } from 'react';
import { useNavigate, useSearch as useAddress } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Pin, PinOff } from 'lucide-react';
import { parseFind, sayFind, writeFilter } from '@cabinet/core/find';
import { groupField } from '@cabinet/core/kinds';
import { kindsQuery, useKinds, useOfKind, usePins, useToday } from '../lib/base.ts';
import { TopActions } from '../shell/TopActions.tsx';
import { Button } from '../ui/ui.tsx';
import { Field, KindChips } from './Field.tsx';
import { Results } from './Results.tsx';
import { tagsQuery, useOpenRow, useSearch } from './search.ts';
import { isEmpty, readTyped, writeTyped, type Typed } from './typed.ts';
import './find.css';

/** `/find?q=`: a search kept as a page, so it can be pinned. It follows the library: what fits later shows up by itself. */
export function FindPage() {
  const { q } = useAddress({ from: '/find' });
  // Without the kinds `kind:recipe` can't be read.
  return useQuery(kindsQuery).isFetched && <Kept q={q} />;
}

function Kept({ q }: { q: string }) {
  const list = useId();
  const field = useRef<HTMLInputElement>(null);
  const kinds = useKinds();
  const now = useToday();
  const navigate = useNavigate();
  const openRow = useOpenRow();
  const { isPinned, toggle } = usePins();

  // What is typed is in the address a moment later. An address from somewhere else starts over.
  const sent = useRef(q);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const keep = (t: Typed) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const next = writeTyped(t);
      sent.current = next;
      void navigate({ to: '/find', search: { q: next }, replace: true });
    }, 350);
  };
  const search = useSearch({ initial: () => readTyped(q, kinds, now), limit: 200, byKind: true, onOpen: openRow, onTyped: keep });
  const { typed, setTyped, reset, data, rows } = search;
  const startOver = useRef(() => {});
  useEffect(() => {
    startOver.current = () => reset(readTyped(q, kinds, now));
  });
  useEffect(() => {
    if (q === sent.current) return;
    sent.current = q;
    clearTimeout(timer.current);
    startOver.current();
  }, [q]);
  // As it is in the address while it says the same, so a pin that says it in another order is still that pin.
  const written = writeTyped(typed);
  const all = written === writeTyped(readTyped(q, kinds, now)) ? q.trim() : written;
  const ref = `search:${all}`;
  const canvases = rows.filter((r) => r.canvas).length;
  const count = data && (data.kind ? (data.counts[data.kind] ?? canvases) : canvases + Object.values(data.counts).reduce((a, b) => a + b, 0));

  return (
    <div className="sh-scroll" data-scroll-restoration-id="find">
      <div className="sh-page fd-page">
        {!isEmpty(typed) && (
          <TopActions>
            <Button icon={isPinned(ref) ? PinOff : Pin} aria-pressed={isPinned(ref)} onClick={() => void toggle(ref)}>
              {isPinned(ref) ? 'Unpin' : 'Pin'}
            </Button>
          </TopActions>
        )}
        <h1 className="page-title">{all ? sayFind(parseFind(all, kinds, now)) : 'Search'}</h1>
        <p className="fd-count">{isEmpty(typed) ? 'Words and filters go together, in any order.' : count === undefined ? ' ' : count === 1 ? '1 result' : `${count} results`}</p>
        <Field ref={field} search={search} list={list} chips label="Search" placeholder="Search everything" />
        <KindChips search={search} />
        {isEmpty(typed) ? (
          <Examples
            onPick={(text) => {
              setTyped(readTyped(text, kinds, now));
              field.current?.focus();
            }}
          />
        ) : (
          <Results search={search} id={list} wide />
        )}
      </div>
    </div>
  );
}

/** What can be typed, with examples that find something in this library. */
function Examples({ onPick }: { onPick: (text: string) => void }) {
  const kinds = useKinds();
  const tags = [...(useQuery(tagsQuery).data?.tags ?? [])].sort((a, b) => b.count - a.count);
  const person = useOfKind('person', kinds.some((k) => k.id === 'person'))?.[0];
  const kind = kinds.find((k) => k.id === 'idea') ?? kinds[0];
  const stages = kinds.flatMap((k) => groupField(k)?.options ?? []).map((o) => o.name);
  const stage = stages.find((s) => s === 'Parked') ?? stages[0];
  const people = kinds.flatMap((k) => k.fields).find((f) => f.kind === 'person');
  const list: Array<[text: string, what: string] | false | undefined> = [
    tags[0] && [`#${tags[0].tag}`, 'Everything with a tag'],
    kind && [writeFilter('kind', kind.id), 'One kind of thing'],
    !!stage && [writeFilter('status', stage), 'Where it stands. Inbox and archived work too'],
    ['made:this-week', 'When it was made: today, yesterday, december, dec-24, 2026'],
    ['changed:last-month', 'When it last changed'],
    !!person && !!people && [writeFilter(people.id, person.slug), 'Any field of a kind by its name'],
    ['has:tasks', 'With open tasks. Also tags, link, picture or file'],
    ['no:tags', 'Without them'],
    ['is:pinned', 'What is pinned in the sidebar'],
    tags[1] && [`-#${tags[1].tag}`, 'Everything but. Works in front of words too'],
  ];
  return (
    <ul className="fd-examples">
      {list.map(
        (x) =>
          x && (
            <li key={x[0]}>
              <button type="button" onClick={() => onPick(x[0])}>
                {x[0]}
              </button>
              <span>{x[1]}</span>
            </li>
          ),
      )}
    </ul>
  );
}
