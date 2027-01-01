// The search over everything (⌘K). Opened with `openPalette`, which can also have it pick an item for something else.
import { useEffect, useId, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Dialog } from 'radix-ui';
import { Pin, PinOff } from 'lucide-react';
import type { ItemSummary } from '@cabinet/core/types';
import { api } from '../lib/api.ts';
import { createOfKind, learn, today, useKinds, usePins } from '../lib/base.ts';
import { RefLink, type How } from '../lib/go.tsx';
import { MOD } from '../lib/meta.ts';
import { setUi, toast, useUi, type PaletteSeed } from '../lib/store.ts';
import { Field, KindChips } from './Field.tsx';
import { Preview } from './Preview.tsx';
import { Results } from './Results.tsx';
import { canMake, type Row } from './rows.ts';
import { useOpenRow, useSearch } from './search.ts';
import { isEmpty, readTyped, writeTyped } from './typed.ts';
import './find.css';

const PHONE = '(max-width: 760px)';
/** On phones the keyboard takes half the screen: how much is left, and where that is. */
function useRoom(): CSSProperties | undefined {
  const [room, setRoom] = useState<CSSProperties>();
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => setRoom(window.matchMedia(PHONE).matches ? { top: view.offsetTop, height: view.height } : undefined);
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, []);
  return room;
}

function useWide(): boolean {
  const [query] = useState(() => window.matchMedia('(min-width: 701px)'));
  const [wide, setWide] = useState(query.matches);
  useEffect(() => {
    const on = () => setWide(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, [query]);
  return wide;
}

export function CommandPalette() {
  const open = useUi((s) => s.palette);
  const mode = useUi((s) => s.paletteMode);
  const given = useUi((s) => s.paletteSeed);
  const seed: PaletteSeed = mode === 'canvases' ? { kind: 'canvas' } : given;
  const field = useRef<HTMLInputElement>(null);
  /** Goes back to how it opened. False when it is like that already. */
  const clear = useRef<() => boolean>(() => false);
  const before = useRef<HTMLElement | null>(null);
  const left = useRef(false);
  const room = useRoom();
  /** Something was opened, so what had the cursor before shouldn't get it back. */
  const leave = () => {
    left.current = true;
    setUi({ palette: false, paletteMode: 'search' });
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => setUi({ palette: o, paletteMode: 'search' })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fd-veil" />
        <Dialog.Content
          className="fd-box"
          style={room}
          aria-describedby={undefined}
          data-testid="palette"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            left.current = false;
            before.current = document.activeElement as HTMLElement | null;
            field.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (!left.current) before.current?.focus?.({ preventScroll: true });
          }}
          onEscapeKeyDown={(e) => {
            if (clear.current()) e.preventDefault();
          }}
        >
          <Dialog.Title className="sr-only">{seed.pick?.title ?? 'Search'}</Dialog.Title>
          <Body key={JSON.stringify([mode, seed.text, seed.kind, seed.how, seed.pick?.title])} seed={seed} field={field} clear={clear} leave={leave} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ seed: { text = '', kind, how, pick }, field, clear, leave }: { seed: PaletteSeed; field: RefObject<HTMLInputElement | null>; clear: RefObject<() => boolean>; leave: () => void }) {
  const list = useId();
  const kinds = useKinds();
  const openRow = useOpenRow();
  const { isPinned, toggle } = usePins();
  const wide = useWide();
  const [start] = useState(() => readTyped(text, kinds, today(), kind ?? null));
  const made = kinds.find((k) => k.id === kind);

  /** A new one for what is being picked for. It isn't opened. */
  const makeAndPick = async (title: string) => {
    try {
      const { item } = await createOfKind(kind!, { title });
      const { items } = await api<{ items: ItemSummary[] }>(`/api/summaries?ids=${encodeURIComponent(item.id)}`);
      learn(items);
      pick!.onPick(items[0]);
    } catch (e) {
      toast(`Couldn’t make that: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
    }
  };
  const search = useSearch({
    initial: () => start,
    only: !!pick,
    picks: !!pick,
    make: pick && ((title) => ({ first: [], last: made && canMake(made) && title ? [{ key: `make:${made.id}`, title: `New ${made.name.toLowerCase()} “${title}”`, face: made, about: 'Makes it and picks it.', makes: true, score: 0, run: () => void makeAndPick(title) }] : [] })),
    onOpen: (row: Row, where?: How) => {
      leave();
      if (pick && row.item) pick.onPick(row.item);
      else openRow(row, where);
    },
  });
  const { typed, setTyped, chosen, data } = search;
  const all = writeTyped(typed);
  const ref = `search:${all}`;

  useEffect(() => {
    clear.current = () => {
      if (all === writeTyped(start)) return false;
      setTyped(start);
      return true;
    };
  });

  return (
    <>
      <Field
        ref={field}
        search={search}
        list={list}
        chips
        only={!!pick}
        how={how}
        label="Search"
        placeholder={pick?.title ?? (kind === 'canvas' ? 'Open canvas…' : 'Search, paste a link, or say what to do')}
        onClose={() => setUi({ palette: false, paletteMode: 'search' })}
      />
      <KindChips search={search} only={!!pick} />
      <div className="fd-body">
        <Results search={search} id={list} how={how} palette picks={!!pick} onGo={leave} />
        {wide && <Preview row={chosen} words={data?.marks ?? []} onGo={leave} />}
      </div>
      <footer className="fd-foot">
        <span>
          <kbd>↵</kbd> {chosen?.insert ? 'finish the filter' : pick ? 'pick' : how === 'tab' ? 'open in a new tab' : chosen?.run ? 'do it' : 'open'}
        </span>
        {!pick && chosen?.ref && (
          <>
            <span>
              <kbd>⇧↵</kbd> beside
            </span>
            <span>
              <kbd>{MOD === '⌘' ? '⌘↵' : 'Ctrl ↵'}</kbd> new tab
            </span>
          </>
        )}
        <span>
          <kbd>⇥</kbd> {chosen?.insert ? 'the same' : 'next kind'}
        </span>
        {!pick &&
          (isEmpty(typed) ? (
            <em>Try #tag, status:parked or made:this-week</em>
          ) : (
            <>
              <RefLink to={ref} onGo={leave} draggable={false}>
                Open as a page
              </RefLink>
              <button type="button" aria-pressed={isPinned(ref)} onClick={() => void toggle(ref)}>
                {isPinned(ref) ? <PinOff strokeWidth={1.8} aria-hidden /> : <Pin strokeWidth={1.8} aria-hidden />}
                {isPinned(ref) ? 'Unpin this search' : 'Pin this search'}
              </button>
            </>
          ))}
      </footer>
    </>
  );
}
