import { useEffect, useRef, useState } from 'react';
import { findMarks } from '@cabinet/core/find';
import { howOf, RefLink, type How } from '../lib/go.tsx';
import { RightClick } from '../ui/menus.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Face, Pill } from '../ui/ui.tsx';
import { optionId } from './Field.tsx';
import type { Row } from './rows.ts';
import type { Search } from './search.ts';

/** A text with the words that were searched for marked. `inside`: also in the middle of other words, for titles. */
export function Marked({ text, words, inside }: { text: string; words: readonly string[]; inside?: boolean }) {
  const marks = findMarks(text, words, inside);
  if (!marks.length) return text;
  return (
    <>
      {marks.map(([from, to], i) => (
        <span key={from}>
          {text.slice(i ? marks[i - 1][1] : 0, from)}
          <mark>{text.slice(from, to)}</mark>
        </span>
      ))}
      {text.slice(marks.at(-1)![1])}
    </>
  );
}

interface ResultsProps {
  search: Search;
  id: string;
  /** Where a click opens things. */
  how?: How;
  /** Room for the stage and the date as well as the kind. */
  wide?: boolean;
  /** In the palette the line under the pointer is the one that is chosen, and nothing can be dragged out of it. */
  palette?: boolean;
  /** Lines are buttons that give back what was picked, not links. */
  picks?: boolean;
  onGo?: () => void;
}

export function Results({ search, id, how, wide, palette, picks, onGo }: ResultsProps) {
  const { groups, chosen, data, typed, error, found } = search;
  const list = useRef<HTMLDivElement>(null);
  const menu = useRefMenu();
  const [over, setOver] = useState<Row | null>(null);
  const words = data?.marks ?? [];
  const key = chosen?.key;
  /** Everything is of a kind that is named already, so the end of the line can say something else. */
  const known = !!data?.kind || (wide && !words.length);

  // The keyboard takes the list along; another search starts at the top.
  const input = data?.query.input;
  useEffect(() => {
    if (palette) list.current?.scrollTo({ top: 0 });
  }, [input, typed.kind, palette]);
  const byKey = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => (byKey.current = e.key === 'ArrowDown' || e.key === 'ArrowUp');
    const onMove = () => (byKey.current = false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointermove', onMove, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointermove', onMove, true);
    };
  }, []);
  useEffect(() => {
    if (key && byKey.current) document.getElementById(optionId(id, key))?.scrollIntoView({ block: 'nearest' });
  }, [id, key]);

  const hit = (row: Row) => {
    const shared = {
      id: optionId(id, row.key),
      role: 'option',
      className: 'fd-hit',
      'aria-selected': row.key === key,
      'data-done': row.task?.done || undefined,
      tabIndex: -1,
      onPointerMove: palette && row.key !== key ? () => search.choose(row) : undefined,
      onContextMenu: () => setOver(row),
      // The cursor stays in the field.
      onMouseDown: palette ? (e: React.MouseEvent) => e.preventDefault() : undefined,
    };
    const Sign = row.sign;
    // What was typed is in there anyway when it is what would be made.
    const marks = row.insert || row.makes ? [] : words;
    const inside = (
      <>
        {Sign ? (
          <span className="ui-tile c-gray" data-size="lg" aria-hidden>
            <Sign strokeWidth={1.8} />
          </span>
        ) : (
          <Face info={row.face} size="lg" />
        )}
        <b>
          <Marked text={row.title} words={marks} inside />
        </b>
        <span className="fd-what">
          {(wide || known) && row.stage && <Pill {...row.stage} size="sm" />}
          {(!known || row.task || row.insert) && row.what}
          {row.date && (wide || (known && !row.stage)) && <time>{row.date}</time>}
        </span>
        {row.line && (
          <span className="fd-line">
            <Marked text={row.line} words={marks} />
          </span>
        )}
      </>
    );
    if (row.ref && !row.insert && !picks) {
      return (
        <RefLink key={row.key} {...shared} to={row.ref} item={row.item} how={how} onGo={onGo} draggable={!palette}>
          {inside}
        </RefLink>
      );
    }
    return (
      <button key={row.key} type="button" {...shared} onClick={(e) => search.open(row, howOf(e) ?? how)}>
        {inside}
      </button>
    );
  };

  const text = data?.query.text ?? '';
  const nothing = !!data && !found && !/^https?:/.test(text);
  const body = (
    <div
      ref={list}
      className="fd-list"
      id={id}
      role="listbox"
      aria-label="Results"
      // Into a note it goes as a link to the page.
      onDragStart={(e) => {
        const row = search.rows.find((r) => r.item && optionId(id, r.key) === (e.target as HTMLElement).closest('.fd-hit')?.id);
        if (row?.item) e.dataTransfer.setData('text/plain', `[[${row.item.slug}]]`);
      }}
      onContextMenuCapture={(e) => {
        // The browser's own menu anywhere but on something that has a place.
        if (palette || !(e.target as HTMLElement).closest('a.fd-hit')) e.stopPropagation();
      }}
    >
      {error && !data ? <p className="fd-none">The search didn’t answer: {error.message}</p> : null}
      {nothing && groups[0]?.id !== 'finish' && (
        <p className="fd-none">
          {text ? `Nothing for “${text}”${typed.kind || typed.filters.length ? ' here' : ''}.` : 'Nothing here yet.'}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.id} role="group" aria-label={g.head ?? 'Best matches'} className="fd-group">
          {g.head && (
            <h3>
              {g.head}
              {!!g.count && <small>{g.count}</small>}
            </h3>
          )}
          {g.rows.map(hit)}
        </div>
      ))}
    </div>
  );
  if (palette) return body;
  return <RightClick entries={over?.ref ? menu({ ref: over.ref, title: over.title, icon: over.face.icon, color: over.face.color, item: over.task ? undefined : over.item }) : []}>{body}</RightClick>;
}
