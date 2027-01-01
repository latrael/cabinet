import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useIsFetching, useQueryClient, type Query } from '@tanstack/react-query';
import { LayoutDashboard } from 'lucide-react';
import type { HomeBlock } from '@cabinet/core/layout';
import { clamp } from '../lib/panel.ts';
import { getUi, toast } from '../lib/store.ts';
import { TopActions } from '../shell/TopActions.tsx';
import { Button } from '../ui/ui.tsx';
import { startArranging, stopArranging, useArranging } from './arrange.ts';
import { Begin } from './Begin.tsx';
import { Block } from './blocks.tsx';
import { ArrangeContext, useArrange, type Arrange, type Carried } from './Frame.tsx';
import { isCalm, isStacked, measure, roomiest, slotOf, useSliding } from './measure.ts';
import { addColumn, blockOf, dropAt, isThere, mainColumn, move, placeOf, put, remove, removeColumn, resizeColumns, restoreColumn, spareColumn, stackOrder, stepTo, type Home, type Op, type Place } from './ops.ts';
import { useHome } from './save.ts';
import { slide } from './slide.ts';
import { Tray } from './Tray.tsx';
import './home.css';

/** Home was on screen before, so what it shows is known already. */
let seen = false;
const isNew = { predicate: (q: Query) => q.state.data === undefined };

/** The first time, wait a moment for what the blocks show, so they come in together and nothing jumps. */
function useReady(home: Home | undefined): boolean {
  const qc = useQueryClient();
  const [ready, setReady] = useState(seen);
  const loading = useIsFetching(isNew) > 0;
  useEffect(() => {
    if (!home || ready) return;
    const done = () => {
      seen = true;
      setReady(true);
    };
    if (!qc.isFetching(isNew)) return done();
    const t = setTimeout(done, 500);
    return () => clearTimeout(t);
  }, [home, loading, qc, ready]);
  return ready;
}

/** The line between a column and the next, to make one wider and the other narrower. */
function Split({ home, col, root }: { home: Home; col: number; root: RefObject<HTMLElement | null> }) {
  const { change, draft } = useArrange();
  const width = home[col].width;
  /** What moving the line by some pixels does. No column gets too narrow to use. */
  const moved = (): ((by: number) => Op) => {
    const pixels = measure(root.current!).reduce((n, c) => n + c.right - c.left, 0);
    const perPixel = home.reduce((n, c) => n + c.width, 0) / pixels;
    return (by) => resizeColumns(col, by * perPixel, 150 * perPixel);
  };
  return (
    <div
      className="hm-split"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Between columns ${col + 1} and ${col + 2}`}
      aria-valuenow={Math.round((width / (width + home[col + 1].width)) * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      title="Drag to resize"
      onPointerDown={(e) => {
        const by = moved();
        let op: Op | undefined;
        slide(e, {
          move: ({ dx }) => draft((op = by(dx))),
          end: (kept) => {
            if (kept && op) change(op);
            draft();
          },
        });
      }}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (!by) return;
        e.preventDefault();
        change(moved()(by * (e.shiftKey ? 4 : 1)));
      }}
    />
  );
}

/** `/`: the page you arrange yourself. */
export function HomePage() {
  const { home: live, change: save } = useHome();
  const on = useArranging();
  const ready = useReady(live);
  const root = useRef<HTMLDivElement>(null);
  /** Home as it was when a drag started, with what the drag does to it. What changes elsewhere meanwhile waits. */
  const [held, setHeld] = useState<{ home: Home; op?: Op } | null>(null);
  const home = useMemo(() => (held ? (held.op ? held.op(held.home) : held.home) : live), [held, live]);
  const [drag, setDrag] = useState<{ what: Carried; to: Place | null } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [said, say] = useState('');

  const latest = useRef(home);
  useLayoutEffect(() => {
    latest.current = home;
  }, [home]);

  const remember = useSliding(root, home);
  const change = useCallback(
    (op: Op) => {
      remember();
      save(op);
    },
    [remember, save],
  );
  /** What to do once a change is on screen: bring a new block into view, give the focus back to a grip. */
  const after = useRef<((root: HTMLElement) => void) | null>(null);
  useLayoutEffect(() => {
    if (root.current) after.current?.(root.current);
    after.current = null;
  }, [home]);

  const add = useCallback(
    (block: HomeBlock, to?: Place) => {
      after.current = (el) => {
        const slot = slotOf(el, block.id);
        slot?.scrollIntoView({ block: 'center', behavior: isCalm() ? 'auto' : 'smooth' });
        slot?.querySelector('.hm-block')?.animate([{ outlineColor: 'var(--color-lamp)' }, {}], { duration: 1400, easing: 'ease-in' });
        slot?.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true });
      };
      change(put(block, to ?? roomiest(root.current!)));
    },
    [change],
  );

  const arrange = useMemo<Arrange>(() => {
    const focusGrip = (id: string) => (el: HTMLElement) => {
      const slot = slotOf(el, id);
      slot?.querySelector<HTMLElement>('.hm-grip')?.focus({ preventScroll: true });
      slot?.scrollIntoView({ block: 'nearest' });
    };
    return {
      on,
      change: save,
      draft: (op) => setHeld((h) => (op ? { home: h?.home ?? latest.current!, op } : null)),
      step: (id, name, key) => {
        if (!key.startsWith('Arrow')) return false;
        const now = latest.current!;
        const to = stepTo(now, id, key, isStacked(root.current!) ? stackOrder(now) : undefined);
        if (!to) return true;
        after.current = focusGrip(id);
        change(move(id, to));
        const { blocks } = move(id, to)(now)[to.col];
        say(`${name} is in column ${to.col + 1}, ${blocks.findIndex((b) => b.id === id) + 1} of ${blocks.length}`);
        return true;
      },
      remove: (id, name) => {
        const now = latest.current!;
        const block = blockOf(now, id);
        const place = placeOf(now, id);
        if (!block || !place) return;
        const beside = place.before ?? now[place.col].blocks.at(-2)?.id;
        after.current = beside ? focusGrip(beside) : null;
        change(remove(id));
        toast(`Removed “${name}”`, { action: { label: 'Undo', run: () => change(put(block, place)) }, ms: 7000 });
      },
      carry: (e, what) => {
        const started = latest.current!;
        const scroller = root.current!.closest<HTMLElement>('.sh-scroll');
        const at = pointer.current;
        let to: Place | null = null;
        let frame = 0;
        // Near the top or the bottom the page scrolls along. Something from the tray starts there, so it has to leave first.
        let inside = false;
        const look = () => {
          const place = dropAt(measure(root.current!), at.x, at.y);
          to = place && !(what.id && isThere(started, what.id, place)) ? place : null;
          setDrag((d) => (d && d.to?.col === to?.col && d.to?.before === to?.before ? d : { what, to }));
          if (ghost.current) ghost.current.style.translate = `${at.x}px ${at.y}px`;
        };
        const follow = () => {
          frame = requestAnimationFrame(follow);
          if (!scroller) return;
          const { top, bottom } = scroller.getBoundingClientRect();
          const past = at.y < top + 56 ? at.y - top - 56 : at.y > bottom - 56 ? at.y - bottom + 56 : 0;
          if (!past) inside = true;
          else if (inside) {
            scroller.scrollTop += clamp(past, -70, 70) / 5;
            look();
          }
        };
        slide(e, {
          move: ({ x, y }) => {
            at.x = x;
            at.y = y;
            if (!frame) {
              setHeld({ home: started });
              frame = requestAnimationFrame(follow);
            }
            look();
          },
          end: (kept) => {
            cancelAnimationFrame(frame);
            setDrag(null);
            setHeld(null);
            if (!kept || !to) return;
            if (what.id) change(move(what.id, to));
            else add(what.make!(), to);
          },
        });
      },
    };
  }, [add, change, on, save]);

  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      // A menu, a field or the search that is open takes it first.
      if (e.key === 'Escape' && !e.defaultPrevented && !getUi().palette && !getUi().capture) stopArranging();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);

  if (!home) return null;

  const main = mainColumn(home);
  const takeColumn = (col: number) => {
    const column = home[col];
    change(removeColumn(col, home.length));
    if (column.blocks.length) toast('Removed a column. What was in it is in the one beside it.', { action: { label: 'Undo', run: () => change(restoreColumn(col, column)) }, ms: 7000 });
  };
  const Ghost = drag?.what.icon;

  return (
    <ArrangeContext value={arrange}>
      <TopActions>
        {on ? (
          <Button tone="dark" onClick={stopArranging}>
            Done
          </Button>
        ) : (
          <Button icon={LayoutDashboard} onClick={startArranging}>
            Arrange
          </Button>
        )}
      </TopActions>
      <div className="hm-page" data-testid="home" data-arranging={on || undefined} data-waiting={!ready || undefined} data-dragging={!!held || undefined}>
        <h1 className="sr-only">Home</h1>
        <div ref={root} className="hm" data-main={main === 0 ? 'first' : 'later'} data-columns={home.length} style={{ '--others': home.length - 1 } as CSSProperties}>
          {home.map((c, i) => (
            <div key={i} className="hm-col" data-main={i === main || undefined} style={{ '--w': c.width } as CSSProperties}>
              {c.blocks.map((b, n) => (
                <div
                  key={b.id}
                  className="hm-slot"
                  data-slot={b.id}
                  data-carried={drag?.what.id === b.id || undefined}
                  data-before={(drag?.to?.col === i && drag.to.before === b.id) || undefined}
                  data-after={(drag?.to?.col === i && drag.to.before === null && n === c.blocks.length - 1) || undefined}
                >
                  <Block block={b} />
                </div>
              ))}
              {on && !c.blocks.length && (
                <div className="hm-hole" data-over={drag?.to?.col === i || undefined}>
                  Drag something here
                  {home.length > 1 && (
                    <button type="button" onClick={() => takeColumn(i)}>
                      Remove this column
                    </button>
                  )}
                </div>
              )}
              {!on && i === main && <Begin />}
              {on && i < home.length - 1 && <Split home={home} col={i} root={root} />}
            </div>
          ))}
        </div>
        {on && <Tray home={home} onAdd={add} onCarry={arrange.carry} onColumns={(by) => (by > 0 ? change(addColumn(home.length)) : takeColumn(spareColumn(home)))} />}
        <p className="sr-only" aria-live="polite">
          {said}
        </p>
      </div>
      {drag &&
        createPortal(
          <div ref={ghost} className="hm-ghost" aria-hidden style={{ translate: `${pointer.current.x}px ${pointer.current.y}px` }}>
            {Ghost && <Ghost strokeWidth={1.8} />}
            {drag.what.name}
          </div>,
          document.body,
        )}
    </ArrangeContext>
  );
}
