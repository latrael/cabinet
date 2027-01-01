import { useCallback, useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownUp, Check, Ellipsis, LayoutGrid, Plus, Search, SlidersHorizontal, SquareKanban, Table2, X } from 'lucide-react';
import { DAY_KIND, groupField, kindOf, type Kind, type KindView } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { kindsQuery, ofKindQuery } from '../lib/base.ts';
import { itemInfo, useMake } from '../lib/go.tsx';
import { openKindEditor } from '../lib/store.ts';
import { MenuButton, RightClick, type MenuEntry } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Button, Empty, IconButton, optionColor, Segmented, Tag, Tile } from '../ui/ui.tsx';
import { saveView, useListEdits } from './edit.ts';
import { columnsOf, groupOf, groupsOf, isWritten, matches, NONE, parseSort, sortItems, sortKeys, sortText, viewOf, type Sort } from './list.ts';
import { Suggested } from './Suggested.tsx';
import { useTyped } from './useTyped.ts';
import { Board, Cards, Table, type ListActs } from './Views.tsx';
import './kinds.css';

const VIEWS: Array<{ value: KindView; label: string; icon: typeof LayoutGrid; bare: true }> = [
  { value: 'cards', label: 'Cards', icon: LayoutGrid, bare: true },
  { value: 'board', label: 'Board', icon: SquareKanban, bare: true },
  { value: 'table', label: 'Table', icon: Table2, bare: true },
];

/** What the address says about the list. See the route in main.tsx. */
interface ListSearch {
  view?: string;
  sort?: string;
  where?: string;
  q?: string;
  tag?: string;
}

/** `/k/$kind`: everything of a kind. */
export function KindPage() {
  const { kind: id } = useParams({ from: '/k/$kind' });
  const { data, isSuccess } = useQuery(kindsQuery);
  const kind = data?.kinds.find((k) => k.id === id);
  if (kind) return <KindList key={id} kind={kind} kinds={data!.kinds} suggested={data!.suggested[id] ?? 0} />;
  return (
    <div className="sh-scroll" data-scroll-restoration-id="kind">
      {isSuccess && (
        <Empty title="There is no kind like that">
          It may have been removed. What was in it is under Notes.
          <div className="kd-empty-acts">
            <Button icon={Plus} onClick={() => openKindEditor('new')}>
              New kind
            </Button>
          </div>
        </Empty>
      )}
    </div>
  );
}

function KindList({ kind, kinds, suggested }: { kind: Kind; kinds: Kind[]; suggested: number }) {
  const search = useSearch({ from: '/k/$kind' });
  const navigate = useNavigate({ from: '/k/$kind' });
  const set = useCallback((patch: ListSearch) => void navigate({ search: (s: ListSearch) => ({ ...s, ...patch }), replace: true }), [navigate]);
  const [typed, setTyped] = useTyped(search.q ?? '', useCallback((q: string) => set({ q: q.trim() ? q : undefined }), [set]));
  const words = useDeferredValue(typed);

  const qc = useQueryClient();
  const make = useMake();
  const menuOf = useRefMenu();
  const edits = useListEdits();
  const list = useQuery(ofKindQuery(kind.id));
  const items = list.data;
  const group = groupField(kind);
  const view = viewOf(search.view, kind);
  const sort = useMemo(() => parseSort(search.sort, kind), [search.sort, kind]);

  const found = useMemo(() => (items ?? []).filter((i) => (!search.tag || i.tags.includes(search.tag)) && matches(i, words)), [items, search.tag, words]);
  const sorted = useMemo(() => sortItems(found, kind, sort), [found, kind, sort]);
  const shown = useMemo(() => (group && search.where ? sorted.filter((i) => groupOf(i, group).toLowerCase() === search.where!.toLowerCase()) : sorted), [group, search.where, sorted]);
  const columns = useMemo(() => columnsOf(kind, items ?? []), [items, kind]);
  // A board shows every stage it can have; the tabs only those something is at.
  const groups = useMemo(() => (group ? groupsOf(shown, group).filter((g) => !search.where || g.name.toLowerCase() === search.where.toLowerCase()) : []), [group, search.where, shown]);
  const tabs = useMemo(() => {
    if (!group || !items) return [];
    const counts = new Map(groupsOf(found, group).map((g) => [g.name, g.items.length]));
    const used = groupsOf(items, group).filter((g) => g.items.length);
    return used.some((g) => g.name !== NONE) ? used.map((g) => ({ ...g, count: counts.get(g.name) ?? 0 })) : [];
  }, [found, group, items]);

  const addNew = (stage?: string) => {
    const at = stage ?? (search.where && search.where !== NONE ? search.where : undefined);
    void make(kind.id, { ...(group && at && { fields: { [group.id]: at } }), ...(search.tag && { tags: [search.tag] }) });
  };
  const setSort = (s: Sort) => set({ sort: sortText(s, kind) });
  const sortBy = (key: string) => setSort(sort.key === key ? { key, turned: !sort.turned } : { key, turned: false });
  const keys = sortKeys(kind);
  const sortKey = keys.find((k) => k.key === sort.key) ?? { label: kind.fields.find((f) => f.id === sort.key)?.label ?? '', ways: ['first to last', 'last to first'] };
  const way = sortKey.ways[sort.turned ? 1 : 0];

  // ------------------------------------------------------------ one menu for everything in the list

  const [aim, setAim] = useState<{ id?: string; field?: string }>({});
  const wanted = useRef<string | undefined>(undefined);
  const acts = useMemo<ListActs>(
    () => ({
      menu: (button, field) => {
        wanted.current = field;
        const box = button.getBoundingClientRect();
        button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom + 4 }));
      },
      onTag: (tag) => set({ tag }),
    }),
    [set],
  );
  const takeAim = (target: EventTarget) => {
    setAim({ id: (target as Element).closest<HTMLElement>('[data-item]')?.dataset.item, field: wanted.current });
    wanted.current = undefined;
  };

  const choices = (item: ItemSummary, fieldId: string): MenuEntry[] => {
    const field = kind.fields.find((f) => f.id === fieldId);
    if (!field) return [];
    const now = groupOf(item, field);
    return [
      ...(field.options ?? []).map(
        (o): MenuEntry => ({ label: o.name, face: <i className={`kd-dot c-${optionColor(field, o.name)}`} aria-hidden />, hint: o.name === now ? '✓' : undefined, run: () => o.name !== now && void edits.setField(item, field.id, o.name) }),
      ),
      now !== NONE && 'line',
      now !== NONE && { label: `No ${field.label.toLowerCase()}`, icon: X, run: () => void edits.setField(item, field.id, null) },
    ];
  };
  const kindMenu = menuOf({ ref: `kind:${kind.id}`, title: kind.plural, icon: kind.icon, color: kind.color, kind }, { more: ['line', { label: 'Edit this kind', icon: SlidersHorizontal, run: () => openKindEditor(kind.id) }] });
  const aimed = aim.id ? items?.find((i) => i.id === aim.id) : undefined;
  const entries: MenuEntry[] = !aimed
    ? [isWritten(kind) && { label: `New ${kind.name.toLowerCase()}`, icon: Plus, run: () => addNew() }, ...kindMenu]
    : aim.field
      ? choices(aimed, aim.field)
      : menuOf(itemInfo(aimed, kinds), {
          more: [
            'line',
            group && { label: `Change ${group.label.toLowerCase()}`, icon: SquareKanban, entries: choices(aimed, group.id) },
            kind.id !== DAY_KIND && {
              label: 'Make it a…',
              icon: SlidersHorizontal,
              entries: kinds.filter((k) => k.id !== kind.id && k.id !== DAY_KIND).map((k): MenuEntry => ({ label: k.name, face: <Tile icon={k.icon} color={k.color} />, run: () => void edits.setKind(aimed, k, kindOf(aimed, kinds), kinds) })),
            },
          ],
        });

  // ------------------------------------------------------------ what is on screen

  const narrowed = !!(words.trim() || search.where || search.tag);
  const clear = () => {
    setTyped('');
    set({ q: undefined, where: undefined, tag: undefined });
  };
  const newLabel = kind.id === DAY_KIND ? 'Write today’s' : isWritten(kind) ? `New ${kind.name.toLowerCase()}` : 'Save something';

  let body: ReactNode = null;
  if (list.isError && !items) {
    body = (
      <Empty title={`Couldn’t get your ${kind.plural.toLowerCase()}`}>
        {list.error.message}
        <div className="kd-empty-acts">
          <Button onClick={() => void list.refetch()}>Try again</Button>
        </div>
      </Empty>
    );
  } else if (items && !items.length) {
    body = <NothingYet kind={kind} label={newLabel} onNew={() => addNew()} />;
  } else if (items && !shown.length && !(view === 'board' && !narrowed)) {
    body = (
      <Empty title="Nothing here">
        Try fewer words or another filter.
        <div className="kd-empty-acts">
          <Button onClick={clear}>Show all {kind.plural.toLowerCase()}</Button>
        </div>
      </Empty>
    );
  } else if (items && view === 'board') {
    body = <Board kind={kind} groups={groups} acts={acts} onMove={(item, to) => void edits.setField(item, group!.id, to === NONE ? null : to)} onAdd={isWritten(kind) ? addNew : undefined} />;
  } else if (items && view === 'table') {
    body = <Table kind={kind} items={shown} group={group} columns={columns} sort={sort} acts={acts} onSort={sortBy} />;
  } else if (items) {
    const add = isWritten(kind) && !words.trim() && (
      <button type="button" className="kd-add" onClick={() => addNew()}>
        <Plus strokeWidth={1.8} aria-hidden />
        New {kind.name.toLowerCase()}
      </button>
    );
    body = <Cards kind={kind} items={shown} group={group} acts={acts} add={add} />;
  }

  return (
    <div className="kd" data-testid="kind-page" data-kind={kind.id}>
      <header className="kd-head">
        <Tile icon={kind.icon} color={kind.color} size="lg" />
        <h1>{kind.plural}</h1>
        <MenuButton label={`More for ${kind.plural}`} entries={kindMenu} align="start">
          <Ellipsis strokeWidth={1.8} aria-hidden />
        </MenuButton>
        <label className="ui-group kd-find">
          <Search strokeWidth={1.8} aria-hidden />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && typed && (e.stopPropagation(), setTyped(''))} placeholder="Filter" aria-label={`Filter ${kind.plural.toLowerCase()}`} />
        </label>
        <Button icon={kind.id === DAY_KIND ? undefined : Plus} tone="dark" onClick={() => addNew()} aria-label={newLabel}>
          <span className="kd-long">{newLabel}</span>
          <span className="kd-short">{kind.id === DAY_KIND ? 'Today' : 'New'}</span>
        </Button>
      </header>
      <div className="kd-bar">
        <div className="kd-tabs" role="group" aria-label={group ? `Filter by ${group.label.toLowerCase()}` : 'Filter'}>
          <button type="button" className="ui-vtab" aria-pressed={!search.where} onClick={() => set({ where: undefined })}>
            All <span className="kd-count">{found.length}</span>
          </button>
          {tabs.map((t) => (
            <button key={t.name} type="button" className="ui-vtab" aria-pressed={search.where?.toLowerCase() === t.name.toLowerCase()} onClick={() => set({ where: t.name })}>
              {t.label} <span className="kd-count">{t.count}</span>
            </button>
          ))}
          {search.tag && (
            <span className="kd-tagged">
              <Tag tag={search.tag} plain />
              <IconButton icon={X} label={`Not only ${search.tag}`} onClick={() => set({ tag: undefined })} />
            </span>
          )}
        </div>
        <MenuButton
          label={`Sorted by ${sortKey.label.toLowerCase()}, ${way}`}
          className="ui-button kd-sort"
          entries={keys.map((k): MenuEntry => ({ label: k.label, icon: k.key === sort.key ? Check : undefined, face: k.key === sort.key ? undefined : <i className="kd-dot" aria-hidden />, hint: k.key === sort.key ? way : undefined, run: () => sortBy(k.key) }))}
        >
          <ArrowDownUp strokeWidth={1.8} aria-hidden />
          <span>{sortKey.label}</span>
        </MenuButton>
        <Segmented
          label="View"
          value={view}
          options={VIEWS.filter((v) => v.value !== 'board' || group)}
          onChange={(v) => {
            if (search.view) set({ view: undefined });
            if (v !== (kind.view ?? 'cards')) void saveView(qc, kind.id, v);
          }}
        />
      </div>
      <RightClick entries={entries}>
        <div className="sh-scroll kd-body" data-scroll-restoration-id="kind" data-view={view} onContextMenuCapture={(e) => takeAim(e.target)} onPointerDownCapture={(e) => e.pointerType !== 'mouse' && takeAim(e.target)}>
          {suggested > 0 && <Suggested kind={kind} kinds={kinds} />}
          {body}
        </div>
      </RightClick>
    </div>
  );
}

const inWords = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l.join(''));

/** Before there is one: what each of them is, going by what the kind says about itself. */
function NothingYet({ kind, label, onNew }: { kind: Kind; label: string; onNew: () => void }) {
  const fields = kind.fields.map((f) => f.label);
  const text =
    kind.id === DAY_KIND
      ? 'A page for every day, for what happens and what is on your mind. It is made when you first write in it.'
      : isWritten(kind)
        ? `Each one is a page to write on${fields.length ? `, with fields of its own: ${inWords(fields.slice(0, 4))}` : ''}.`
        : 'Articles, videos and pictures you save from the web come here. Paste a link anywhere in Cabinet to save it.';
  return (
    <div className="kd-none">
      <Tile icon={kind.icon} color={kind.color} size="lg" />
      <h2>No {kind.plural.toLowerCase()} yet</h2>
      <p>{text}</p>
      <Button icon={kind.id === DAY_KIND ? undefined : Plus} onClick={onNew}>
        {label}
      </Button>
    </div>
  );
}
