// The three ways to look at a list: cards, a board with a column for each stage, a table.
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Ellipsis, Plus } from 'lucide-react';
import { dayOf, dayTitle, isDay } from '@cabinet/core/days';
import { DAY_KIND, fieldList, type Kind, type KindField } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { TZ, useToday } from '../lib/base.ts';
import { howOf, itemInfo, RefLink, useGo } from '../lib/go.tsx';
import { InlineText } from '../tasks/InlineText.tsx';
import { dueLabel } from '../tasks/TaskRow.tsx';
import { Face, optionColor, Picture, Pill, tagColor, Tile } from '../ui/ui.tsx';
import { goesDown, groupOf, NONE, type Column, type Group, type Sort } from './list.ts';
import { FieldText, Progress, siteOf, sortOfThing } from './values.tsx';

/** What a list lets you do with an item in it. Stays the same between renders, so cards that didn't change aren't drawn again. */
export interface ListActs {
  /** Opens the menu of the item the button is on, or only the choices of one field. */
  menu: (button: HTMLElement, field?: string) => void;
  onTag: (tag: string) => void;
}

/** A day is called what you would call it: its date, or Today. */
function useNames(item: ItemSummary, kind: Kind) {
  const now = useToday();
  const info = itemInfo({ ...item, kind: kind.id }, [kind]);
  if (kind.id !== DAY_KIND || !isDay(item.slug)) return { info, title: info.title };
  const weekday = new Date(`${item.slug}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return { info, weekday, title: item.slug === now ? 'Today' : dayTitle(item.slug).replace(`, ${now.slice(0, 4)}`, '') };
}

function Tags({ tags, max, onTag }: { tags: string[]; max: number; onTag: (tag: string) => void }) {
  return tags.slice(0, max).map((t) => (
    // Typing `#` in the list's field does the same from the keyboard.
    <button key={t} type="button" tabIndex={-1} className={`ui-tag c-${tagColor(t)}`} title={`Only what is tagged ${t}`} onClick={() => onTag(t)}>
      {t}
    </button>
  ));
}

const More = ({ title, acts }: { title: string; acts: ListActs }) => (
  <button type="button" className="kd-more" aria-label={`More for ${title}`} aria-haspopup="menu" title="More" onClick={(e) => acts.menu(e.currentTarget)}>
    <Ellipsis strokeWidth={1.8} aria-hidden />
  </button>
);

interface CardProps {
  item: ItemSummary;
  kind: Kind;
  group?: KindField;
  acts: ListActs;
  /** In a column: as high as what is in it, and without the pill the column has. */
  small?: boolean;
  /** Something in the list has tags, so every card keeps a line for them. */
  tags?: boolean;
}

const Card = memo(function Card({ item, kind, group, acts, small, tags }: CardProps) {
  const { info, title, weekday } = useNames(item, kind);
  const sort = sortOfThing(item, kind);
  const site = siteOf(item);
  const stage = group && !small ? groupOf(item, group) : NONE;
  const progress = kind.fields.find((f) => f.type === 'progress');
  const done = progress && item.fields?.[progress.id];
  // On a board there is room for what to do next: the first thing its text fields say.
  const next = small ? kind.fields.filter((f) => f.type === 'text').flatMap((f) => fieldList(item.fields?.[f.id]))[0] : undefined;
  return (
    <div className="ui-card kd-card" role="listitem" data-item={item.id}>
      <div className="kd-line">
        <Tile icon={sort.icon} color={kind.color} />
        <span>{weekday ?? sort.label}</span>
        {site && <small>{site}</small>}
        {stage !== NONE && <Pill name={stage} color={optionColor(group, stage)} size="sm" />}
      </div>
      <RefLink to={info.ref} item={item} className="kd-name" title={item.title}>
        {title}
      </RefLink>
      {next && (
        <p className="kd-next">
          <InlineText text={next} plain />
        </p>
      )}
      {(small ? item.tags.length > 0 : tags) && (
        <div className="kd-tags">
          <Tags tags={item.tags} max={small ? 3 : 5} onTag={acts.onTag} />
        </div>
      )}
      {done !== undefined && (
        <div className="kd-done">
          <Progress value={done} />
        </div>
      )}
      {info.cover ? <Picture src={info.cover} w={480} className="kd-picture" /> : !small && <div className="kd-lines">{item.excerpt ?? <span className="ui-muted">Nothing written yet</span>}</div>}
      <More title={title} acts={acts} />
    </div>
  );
});

/** How many were drawn last time, so going back to a long list finds its place. */
const drawn = new Map<string, number>();
/** Long lists are drawn in steps: the first screens right away, the rest in the moments after. */
export function useSteps(key: string, total: number): number {
  const [n, setN] = useState(() => drawn.get(key) ?? 60);
  useEffect(() => {
    drawn.set(key, n);
    if (n >= total) return;
    const t = setTimeout(() => setN(n + 90), 40);
    return () => clearTimeout(t);
  }, [key, n, total]);
  return n;
}

interface ViewProps {
  kind: Kind;
  items: ItemSummary[];
  group?: KindField;
  acts: ListActs;
}

export function Cards({ kind, items, group, acts, add }: ViewProps & { /** The card at the end that makes a new one. */ add?: ReactNode }) {
  const n = useSteps(kind.id, items.length);
  const tags = items.some((i) => i.tags.length);
  return (
    <div className="kd-cards" role="list" aria-label={kind.plural}>
      {items.slice(0, n).map((i) => (
        <Card key={i.id} item={i} kind={kind} group={group} acts={acts} tags={tags} />
      ))}
      {add}
    </div>
  );
}

export function Board({ kind, groups, acts, onMove, onAdd }: { kind: Kind; groups: Group[]; acts: ListActs; onMove: (item: ItemSummary, to: string) => void; onAdd?: (to: string) => void }) {
  const dragged = useRef<ItemSummary | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const n = useSteps(kind.id, Math.max(0, ...groups.map((g) => g.items.length)));
  return (
    <div
      className="kd-board"
      onDragStart={(e) => {
        const card = (e.target as Element).closest<HTMLElement>('[data-item]');
        dragged.current = groups.flatMap((g) => g.items).find((i) => i.id === card?.dataset.item) ?? null;
        // The whole card comes along, and not only its name.
        if (card) e.dataTransfer.setDragImage(card, e.clientX - card.getBoundingClientRect().left, e.clientY - card.getBoundingClientRect().top);
      }}
      onDragEnd={() => {
        dragged.current = null;
        setOver(null);
      }}
    >
      {groups.map((g) => (
        <section
          key={g.name}
          className="kd-column"
          aria-label={g.label}
          data-column={g.name}
          data-over={over === g.name || undefined}
          onDragOver={(e) => {
            if (!dragged.current) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setOver(g.name);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver((o) => (o === g.name ? null : o))}
          onDrop={(e) => {
            const item = dragged.current;
            setOver(null);
            if (!item) return;
            e.preventDefault();
            if (!g.items.some((i) => i.id === item.id)) onMove(item, g.name);
          }}
        >
          <header>
            <Pill name={g.label} color={g.color} />
            <span>{g.items.length}</span>
            {onAdd && g.name !== NONE && (
              <button type="button" className="ui-icon" aria-label={`New ${kind.name.toLowerCase()}, ${g.label}`} title={`New ${kind.name.toLowerCase()}`} onClick={() => onAdd(g.name)}>
                <Plus strokeWidth={1.8} aria-hidden />
              </button>
            )}
          </header>
          <div role="list" aria-label={g.label}>
            {g.items.slice(0, n).map((i) => (
              <Card key={i.id} item={i} kind={kind} acts={acts} small />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ table

const Cell = ({ item, kind, column: c, now, acts }: { item: ItemSummary; kind: Kind; column: Column; now: string; acts: ListActs }) => {
  switch (c.is) {
    case 'field': {
      const value = <FieldText field={c.field} value={item.fields?.[c.field.id]} />;
      if (c.field.type !== 'select') return value;
      return (
        <button type="button" className="kd-choice" aria-haspopup="menu" aria-label={`${c.label}: ${fieldList(item.fields?.[c.field.id]).join(', ') || 'none'}`} onClick={(e) => acts.menu(e.currentTarget, c.field.id)}>
          {fieldList(item.fields?.[c.field.id]).length ? value : <span className="kd-unset">Choose</span>}
        </button>
      );
    }
    case 'type':
      return sortOfThing(item, kind).label;
    case 'from':
      return item.url ? (
        <a className="kd-url" href={item.url} target="_blank" rel="noopener noreferrer">
          {siteOf(item)}
        </a>
      ) : (
        siteOf(item)
      );
    case 'lines':
      return item.excerpt;
    case 'tags':
      return (
        <div className="kd-tags">
          <Tags tags={item.tags} max={3} onTag={acts.onTag} />
        </div>
      );
    case 'updated':
      return dueLabel(dayOf(item.updated, TZ), now);
  }
};

const Row = memo(function Row({ item, kind, columns, acts }: { item: ItemSummary; kind: Kind; columns: Column[]; acts: ListActs }) {
  const now = useToday();
  const go = useGo();
  const { info, title, weekday } = useNames(item, kind);
  return (
    <tr
      data-item={item.id}
      onClick={(e) => {
        // Anywhere on the row opens it, except on what does something itself.
        if (!(e.target as Element).closest('a, button') && !getSelection()?.toString()) go(info.ref, howOf(e), { item });
      }}
    >
      <td>
        <div>
          <Face info={info} size="md" />
          <RefLink to={info.ref} item={item} className="kd-row-name" title={item.title}>
            {title}
          </RefLink>
          {weekday && <span className="ui-muted">{weekday}</span>}
          <More title={title} acts={acts} />
        </div>
      </td>
      {columns.map((c) => (
        <td key={c.key} data-is={c.is === 'field' ? c.field.type : c.is}>
          <Cell item={item} kind={kind} column={c} now={now} acts={acts} />
        </td>
      ))}
    </tr>
  );
});

const NOT_SORTED: Column['is'][] = ['type', 'from', 'lines', 'tags'];

export function Table({ kind, items, columns, sort, acts, onSort }: ViewProps & { columns: Column[]; sort: Sort; onSort: (key: string) => void }) {
  const n = useSteps(kind.id, items.length);
  const head = (key: string, label: string, sorts: boolean) => {
    const on = sort.key === key;
    const down = goesDown(sort, kind);
    const Arrow = down ? ArrowDown : ArrowUp;
    return (
      <th key={key} scope="col" aria-sort={on ? (down ? 'descending' : 'ascending') : undefined}>
        {sorts ? (
          <button type="button" onClick={() => onSort(key)}>
            {label}
            {on && <Arrow strokeWidth={2} aria-hidden />}
          </button>
        ) : (
          label
        )}
      </th>
    );
  };
  return (
    <table className="kd-table" aria-label={kind.plural}>
      <thead>
        <tr>
          {head('title', kind.id === DAY_KIND ? 'Day' : 'Name', true)}
          {columns.map((c) => head(c.key, c.label, !NOT_SORTED.includes(c.is)))}
        </tr>
      </thead>
      <tbody>
        {items.slice(0, n).map((i) => (
          <Row key={i.id} item={i} kind={kind} columns={columns} acts={acts} />
        ))}
      </tbody>
    </table>
  );
}
