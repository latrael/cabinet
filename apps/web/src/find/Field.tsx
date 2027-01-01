// The field of a search, with the filters that are finished inside it, and the kinds to choose from.
import { useEffect, useRef, type KeyboardEvent, type Ref as ReactRef } from 'react';
import { Search as SearchIcon, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { parseFind } from '@cabinet/core/find';
import { DAY_KIND, type Color, type Kind } from '@cabinet/core/kinds';
import { canvasesQuery } from '../lib/api.ts';
import { useKinds, useToday } from '../lib/base.ts';
import { howOf, type How } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { tagColor } from '../ui/ui.tsx';
import { canvasesFor } from './rows.ts';
import type { Search } from './search.ts';
import { lookOf } from './suggest.ts';
import { dropLast, isEmpty, NOTHING, typedText } from './typed.ts';

interface Chip {
  /** `null` is all of them. */
  id: string | null;
  label: string;
  icon?: string;
  color: Color;
}

export const chipsOf = (kinds: Kind[], only?: boolean): Chip[] => [
  { id: null, label: 'All', color: 'gray' },
  ...kinds.map((k): Chip => ({ id: k.id, label: k.id === DAY_KIND ? 'Days' : k.plural, icon: k.icon, color: k.color })),
  ...(only
    ? []
    : ([
        { id: 'canvas', label: 'Canvases', icon: 'frame', color: 'teal' },
        { id: 'task', label: 'Tasks', icon: 'circle-check', color: 'red' },
      ] satisfies Chip[])),
];

/** One kind at a time, and how much there is of each. */
export function KindChips({ search, only }: { search: Search; only?: boolean }) {
  const kinds = useKinds();
  const canvases = useQuery({ ...canvasesQuery, enabled: !only }).data ?? [];
  const { data, typed, setTyped } = search;
  const countOf = (id: string) => (!data ? undefined : id === 'canvas' ? canvasesFor(data, canvases, 'canvas').length : (data.counts[id] ?? 0));
  // They stay on one line, so the results don't jump while the counts change. Tab brings the next one into view.
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    line.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [typed.kind]);
  return (
    <div ref={line} className="fd-chips" role="group" aria-label="Kinds">
      {chipsOf(kinds, only).map(({ id, label, icon, color }) => {
        const Icon = icon && iconOf(icon);
        const count = id === null || !typedText(typed) ? undefined : countOf(id);
        return (
          <button
            key={id ?? 'all'}
            type="button"
            className={`fd-chip c-${color}`}
            aria-pressed={typed.kind === id}
            data-none={count === 0 || undefined}
            // The cursor stays in the field. Tab in there goes along the kinds.
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setTyped({ ...typed, kind: id })}
          >
            {Icon && <Icon strokeWidth={1.8} aria-hidden />}
            {label}
            {!!count && <small>{count}</small>}
          </button>
        );
      })}
    </div>
  );
}

interface FieldProps {
  search: Search;
  /** The id of the list of results. */
  list: string;
  label: string;
  placeholder: string;
  /** There are chips for the kinds, and Tab goes along them. */
  chips?: boolean;
  only?: boolean;
  /** Where ↵ opens things. */
  how?: How;
  autoFocus?: boolean;
  ref?: ReactRef<HTMLInputElement>;
  onClose?: () => void;
}

export function Field({ search, list, label, placeholder, chips, only, how, autoFocus, ref, onClose }: FieldProps) {
  const kinds = useKinds();
  const now = useToday();
  const { typed, setTyped, chosen, rows } = search;
  const filters = typed.filters.flatMap((raw) => {
    const f = parseFind(`${raw} `, kinds, now).filters[0];
    return f ? [{ raw, label: f.label, color: f.key === 'tag' ? tagColor(f.value) : lookOf(f.key, f.value, kinds).color }] : [];
  });

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const done = () => e.preventDefault();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      done();
      search.move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      done();
      search.enter(howOf(e) ?? how);
    } else if (e.key === 'Backspace' && !typed.text && (typed.filters.length || typed.kind)) {
      done();
      setTyped(dropLast(typed));
    } else if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!e.shiftKey && search.finish()) return done();
      if (!chips) return;
      const ids = chipsOf(kinds, only).map((c) => c.id);
      const next = ids.indexOf(typed.kind) + (e.shiftKey ? -1 : 1);
      // Past the last one it goes on to the buttons.
      if (next < 0 || next >= ids.length) return;
      done();
      setTyped({ ...typed, kind: ids[next] });
    } else if (e.key === 'Escape' && !onClose && !isEmpty(typed)) {
      done();
      e.stopPropagation();
      setTyped(NOTHING);
    }
  };

  return (
    <div className="fd-field">
      <SearchIcon strokeWidth={1.8} aria-hidden />
      <div className="fd-typed">
        {!chips && typed.kind && <FilterPill label={chipsOf(kinds).find((c) => c.id === typed.kind)?.label ?? typed.kind} color={lookOf('kind', typed.kind, kinds).color} onRemove={() => setTyped({ ...typed, kind: null })} />}
        {filters.map((f) => (
          <FilterPill key={f.raw} label={f.label} color={f.color} onRemove={() => setTyped({ ...typed, filters: typed.filters.filter((x) => x !== f.raw) })} />
        ))}
        <input
          ref={ref}
          value={typed.text}
          onChange={(e) => setTyped({ ...typed, text: e.target.value })}
          onKeyDown={onKeyDown}
          placeholder={filters.length || (typed.kind && !chips) ? '' : placeholder}
          aria-label={label}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={chosen && optionId(list, chosen.key)}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          type="text"
        />
      </div>
      {(onClose || !isEmpty(typed)) && (
        <button type="button" className="ui-icon" aria-label={onClose ? 'Close' : 'Clear'} title={onClose ? 'Close' : 'Clear'} onClick={onClose ?? (() => setTyped(NOTHING))}>
          <X strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </div>
  );
}

function FilterPill({ label, color, onRemove }: { label: string; color: Color; onRemove: () => void }) {
  return (
    <button type="button" className={`fd-filter c-${color}`} aria-label={`Remove ${label}`} title="Remove" onMouseDown={(e) => e.preventDefault()} onClick={onRemove}>
      {label}
      <X strokeWidth={2} aria-hidden />
    </button>
  );
}

/** Keys have spaces and quotes in them; ids can't. */
export const optionId = (list: string, key: string) => `${list}-${encodeURIComponent(key)}`;
