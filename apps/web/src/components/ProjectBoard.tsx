import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { Focus, GripHorizontal, Minus, Pencil, Plus, StickyNote, Trash2, X } from 'lucide-react';
import { linkKey } from '@cabinet/core/links';
import { itemThumb } from '@cabinet/core/project';
import type { BoardPoint } from '@cabinet/core/types';
import { api, thumbUrl, type ItemSummary } from '../lib/api.ts';
import { acceptLibraryItemDrag, readLibraryItemDrag, writeLibraryItemDrag } from '../lib/library-drag.ts';
import { TYPE_ICON, TYPE_LABEL } from '../lib/meta.ts';
import { boardLayout, CARD_HEIGHT, CARD_WIDTH, pileAt, PILE_WIDTH, type BoardChange, type BoardLayout } from '../lib/project-board.ts';
import { useBoardCamera } from '../lib/useBoardCamera.ts';
import { useBoardEdits } from '../lib/useBoardEdits.ts';
import type { useItem } from '../lib/useItem.ts';
import './project-board.css';

type Box = { kind: 'card' | 'pile' | 'note'; key: string; point: BoardPoint };
type Moving = Box & { cursor: BoardPoint };
type Pointer = { box: Box | { kind: 'pan'; point: BoardPoint }; start: BoardPoint; id: number; moved: boolean };
type Form = { kind: 'pile'; name?: string } | { kind: 'note'; id?: string; text?: string };

const ARROWS: Record<string, BoardPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const toPoint = (x: number, y: number): BoardPoint => [Math.round(x), Math.round(y)];
const shift = (point: BoardPoint, dx: number, dy: number): BoardPoint => toPoint(point[0] + dx, point[1] + dy);
const titleFor = (name: string) => name || 'Unsorted';
const pointStyle = ([left, top]: BoardPoint) => ({ left, top });

function boardBoxes(layout: BoardLayout) {
  return [
    ...layout.piles.map(({ point: [x, y], height }) => ({ x, y, width: PILE_WIDTH, height })),
    ...[...layout.cards, ...layout.notes].map(({ point: [x, y] }) => ({ x, y, width: CARD_WIDTH, height: CARD_HEIGHT })),
  ];
}

function newCardPosition(layout: BoardLayout, section: string): BoardPoint {
  const pile = layout.piles.find((p) => p.name === section) ?? layout.piles[0];
  const cards = layout.cards.filter((card) => card.section === pile.name);
  const x = pile.point[0] + 16;
  let y = pile.point[1] + 50;
  while (cards.some((card) => Math.abs(x - card.point[0]) < CARD_WIDTH && Math.abs(y - card.point[1]) < CARD_HEIGHT)) y += CARD_HEIGHT + 12;
  return [x, y];
}

export function ProjectBoard({ it, byKey, panel }: { it: ReturnType<typeof useItem>; byKey: Map<string, ItemSummary>; panel: boolean }) {
  const item = it.data!.item;
  const { draft, edit } = useBoardEdits(item, it.mutate);
  const layout = useMemo(() => boardLayout(draft), [draft]);
  const boxes = useMemo(() => boardBoxes(layout), [layout]);
  const { camera, viewport, center, clientToWorld, fit, pan, reveal: revealBox, world, zoom } = useBoardCamera(item.id, boxes);
  const reveal = (point: BoardPoint, width = CARD_WIDTH, height = CARD_HEIGHT) => revealBox(point, width, height);
  const navigate = useNavigate();
  const pointer = useRef<Pointer | null>(null);
  const ignoreClick = useRef(false);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    // A hand-edited view: board may predate any saved layout.
    if (!layout.initialized) edit({ kind: 'initialize' });
  }, [edit, layout.initialized]);

  const library = useQuery({
    queryKey: ['project-board-library', filter],
    enabled: panel,
    queryFn: () => api<{ items: ItemSummary[] }>(filter.trim()
      ? `/api/suggest?q=${encodeURIComponent(filter)}&limit=40`
      : '/api/items?exclude=project,collection,memory&status=library,inbox&limit=40&sort=created'),
    placeholderData: (p) => p,
  });
  const excluded = new Set([...byKey.values()].map((i) => i.id).concat(item.id));
  const candidates = (library.data?.items ?? []).filter((i) => !excluded.has(i.id) && i.type !== 'project' && i.type !== 'collection' && i.type !== 'memory' && i.status !== 'archived');

  const addLibraryItem = (entry: ItemSummary, point?: BoardPoint, section?: string) => {
    const pile = section ?? (!point ? layout.piles[0].name : undefined);
    const at = point ?? newCardPosition(layout, pile ?? '');
    edit({ kind: 'add-card', target: entry.slug, point: at, section: pile });
    if (!point) reveal(at);
  };
  const dropLibraryItem = (event: DragEvent<HTMLDivElement>) => {
    if (!acceptLibraryItemDrag(event)) return;
    const payload = readLibraryItemDrag(event.dataTransfer);
    const source = candidates.find((i) => i.id === payload?.id);
    if (!source) return;
    const point = clientToWorld(event.clientX, event.clientY);
    addLibraryItem(source, shift(point, -CARD_WIDTH / 2, -24), pileAt(layout, point));
  };

  const openCard = (target: string) => {
    const destination = byKey.get(linkKey(target));
    if (!destination || destination.id === item.id) return;
    void navigate({ to: '/item/$id', params: { id: destination.id }, state: (previous) => ({ ...previous, cabinetBoard: item.id }) });
  };
  const settle = (box: Box, point: BoardPoint, at?: BoardPoint) => {
    let change: BoardChange;
    switch (box.kind) {
      case 'card':
        change = { kind: 'move-card', target: box.key, point, section: pileAt(layout, at ?? shift(point, CARD_WIDTH / 2, CARD_HEIGHT / 2)) };
        break;
      case 'pile': change = { kind: 'move-pile', name: box.key, point }; break;
      case 'note': change = { kind: 'move-note', id: box.key, point }; break;
    }
    edit(change);
  };
  const arrowMove = (event: KeyboardEvent, box: Box) => {
    if (!Object.hasOwn(ARROWS, event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const [dx, dy] = ARROWS[event.key];
    const step = event.shiftKey ? 64 : 16;
    const point = shift(box.point, dx * step, dy * step);
    settle(box, point);
    reveal(point);
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element) || event.target.closest('[data-board-control]')) return;
    ignoreClick.current = false;
    const target = event.target.closest<HTMLElement>('[data-board-kind]');
    const kind = target?.dataset.boardKind;
    const key = target?.dataset.boardKey ?? '';
    const targetPoint = kind === 'card' ? layout.cards.find((card) => card.target === key)?.point
      : kind === 'pile' ? layout.piles.find((pile) => pile.name === key)?.point
      : kind === 'note' ? layout.notes.find((note) => note.id === key)?.point : undefined;
    const box = targetPoint && (kind === 'card' || kind === 'pile' || kind === 'note')
      ? { kind, key, point: targetPoint } as Box : { kind: 'pan' as const, point: [camera.x, camera.y] as BoardPoint };
    pointer.current = { box, start: [event.clientX, event.clientY], id: event.pointerId, moved: false };
    if (box.kind === 'pan') event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const state = pointer.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.start[0];
    const dy = event.clientY - state.start[1];
    if (!state.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      state.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (state.box.kind === 'pan') pan(state.box.point[0] + dx, state.box.point[1] + dy);
    else setMoving({ ...state.box, point: shift(state.box.point, dx / camera.scale, dy / camera.scale), cursor: clientToWorld(event.clientX, event.clientY) });
  };
  const stopDrag = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const state = pointer.current;
    if (!state || state.id !== event.pointerId) return;
    pointer.current = null;
    setMoving(null);
    if (!state.moved) return;
    ignoreClick.current = true;
    if (cancelled || state.box.kind === 'pan') return;
    const dx = (event.clientX - state.start[0]) / camera.scale;
    const dy = (event.clientY - state.start[1]) / camera.scale;
    settle(state.box, shift(state.box.point, dx, dy), clientToWorld(event.clientX, event.clientY));
  };

  const saveForm = (value: string) => {
    if (!form) return;
    if (form.kind === 'pile' && form.name !== undefined) edit({ kind: 'rename-pile', name: form.name, next: value });
    else if (form.kind === 'pile') {
      const rightmost = layout.piles.reduce((a, b) => a.point[0] + PILE_WIDTH > b.point[0] + PILE_WIDTH ? a : b);
      const point = shift(rightmost.point, PILE_WIDTH + 24, 0);
      edit({ kind: 'add-pile', name: value, point });
      reveal(point, PILE_WIDTH);
    } else if (form.id) edit({ kind: 'save-note', id: form.id, text: value });
    else {
      const point = shift(world(center()), -CARD_WIDTH / 2, -CARD_HEIGHT / 2);
      const nonce = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
      edit({ kind: 'save-note', id: `s-${Date.now().toString(36)}-${nonce}`, text: value, point });
    }
    setForm(null);
  };

  const overPile = moving?.kind === 'card' ? pileAt(layout, moving.cursor) : undefined;
  const movingPile = moving?.kind === 'pile' ? layout.piles.find((pile) => pile.name === moving.key) : undefined;
  return (
    <section className="project-board" aria-label="Project board" data-testid="project-board">
      <div className="project-board-tools">
        <button className="btn btn-sm" onClick={() => setForm({ kind: 'pile' })}><Plus size={14} /> Pile</button>
        <button className="btn btn-sm" onClick={() => setForm({ kind: 'note' })}><StickyNote size={14} /> Sticky note</button>
        <div className="project-board-zoom" role="group" aria-label="Board zoom">
          <button className="btn btn-sm btn-quiet" title="Zoom out" aria-label="Zoom out" onClick={() => zoom('out')}><Minus size={14} /></button>
          <button className="btn btn-sm btn-quiet" aria-label="Actual size" title="Actual size" onClick={() => zoom('reset')}>{Math.round(camera.scale * 100)}%</button>
          <button className="btn btn-sm btn-quiet" title="Zoom in" aria-label="Zoom in" onClick={() => zoom('in')}><Plus size={14} /></button>
          <button className="btn btn-sm btn-quiet" aria-label="Zoom to fit" title="Zoom to fit" onClick={fit}><Focus size={14} /></button>
        </div>
      </div>
      <div className="project-board-workspace" data-panel={panel || undefined}>
        <div
          ref={viewport}
          className="project-board-viewport"
          aria-label="Board canvas"
          role="region"
          tabIndex={0}
          onDragOver={acceptLibraryItemDrag}
          onDrop={dropLibraryItem}
          onPointerDown={startDrag}
          onPointerMove={drag}
          onPointerUp={stopDrag}
          onPointerCancel={(e) => stopDrag(e, true)}
          onLostPointerCapture={(e) => stopDrag(e, true)}
          onClickCapture={(e) => {
            if (!ignoreClick.current || e.detail === 0) return;
            ignoreClick.current = false;
            e.stopPropagation();
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || !Object.hasOwn(ARROWS, e.key)) return;
            e.preventDefault();
            const [dx, dy] = ARROWS[e.key];
            pan(camera.x - dx * 96, camera.y - dy * 96);
          }}
        >
          <div className="project-board-plane" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
            {layout.piles.map((pile) => {
              const box: Box = { kind: 'pile', key: pile.name, point: pile.point };
              const point = moving?.kind === 'pile' && moving.key === pile.name ? moving.point : pile.point;
              return (
                <section key={pile.name} data-board-pile={pile.name} className="project-board-pile" data-over={overPile === pile.name || undefined} style={{ ...pointStyle(point), height: pile.height, width: PILE_WIDTH }}>
                  <header className="project-board-pile-heading">
                    <button className="project-board-pile-label" data-board-kind="pile" data-board-key={pile.name} aria-label={`Move ${titleFor(pile.name)} pile`} title="Drag or use the arrow keys to move" onKeyDown={(e) => arrowMove(e, box)} onFocus={(e) => e.currentTarget.matches(':focus-visible') && reveal(point, PILE_WIDTH, 44)}>
                      <GripHorizontal size={15} /> <span>{titleFor(pile.name)}</span>
                    </button>
                    {pile.name && <button className="btn btn-sm btn-quiet" data-board-control aria-label={`Rename ${pile.name} pile`} onClick={() => setForm({ kind: 'pile', name: pile.name })}><Pencil size={13} /></button>}
                  </header>
                </section>
              );
            })}
            {layout.cards.map((card) => {
              const box: Box = { kind: 'card', key: card.target, point: card.point };
              let point = card.point;
              if (moving?.kind === 'card' && moving.key === card.target) point = moving.point;
              if (moving?.kind === 'pile' && movingPile?.name === card.section) point = shift(point, moving.point[0] - movingPile.point[0], moving.point[1] - movingPile.point[1]);
              const detail = byKey.get(linkKey(card.target));
              const cover = detail?.type === 'image' ? itemThumb(detail) : undefined;
              const title = card.alias ?? detail?.title ?? card.target;
              return (
                <button
                  className="project-board-card"
                  key={card.target}
                  data-board-kind="card"
                  data-board-key={card.target}
                  data-moving={moving?.kind === 'card' && moving.key === card.target || undefined}
                  data-board-card={card.target}
                  style={{ ...pointStyle(point), width: CARD_WIDTH, height: CARD_HEIGHT }}
                  aria-label={detail ? `Open ${title}` : `Missing item ${title}`}
                  onKeyDown={(e) => arrowMove(e, box)}
                  onFocus={(e) => e.currentTarget.matches(':focus-visible') && reveal(point)}
                  onClick={() => openCard(card.target)}
                >
                  <span className="project-board-card-type">{detail ? TYPE_LABEL[detail.type] : 'Missing item'}</span>
                  {cover && <img src={thumbUrl(cover, 400)} alt="" draggable={false} />}
                  <strong>{title}</strong>
                  {(card.context || detail?.why) && <span className="project-board-card-context">{card.context ?? detail?.why}</span>}
                </button>
              );
            })}
            {layout.notes.map((note) => {
              const box: Box = { kind: 'note', key: note.id, point: note.point };
              const point = moving?.kind === 'note' && moving.key === note.id ? moving.point : note.point;
              return (
                <article key={note.id} className="project-board-note" style={{ ...pointStyle(point), width: CARD_WIDTH, height: CARD_HEIGHT }} data-board-kind="note" data-board-key={note.id} data-board-note={note.id}>
                  <header>
                    <button className="btn btn-sm btn-quiet" title="Drag or use the arrow keys to move" aria-label="Move sticky note" onKeyDown={(e) => arrowMove(e, box)} onFocus={(e) => e.currentTarget.matches(':focus-visible') && reveal(point)}><GripHorizontal size={15} /></button>
                    <button className="btn btn-sm btn-quiet ml-auto" data-board-control aria-label="Edit sticky note" onClick={() => setForm({ kind: 'note', id: note.id, text: note.text })}><Pencil size={13} /></button>
                    <button className="btn btn-sm btn-quiet" data-board-control aria-label="Delete sticky note" onClick={() => edit({ kind: 'delete-note', id: note.id })}><Trash2 size={13} /></button>
                  </header>
                  <p className="project-board-note-text">{note.text}</p>
                </article>
              );
            })}
          </div>
        </div>
        {panel && (
          <aside className="project-board-library" data-testid="board-library-panel" aria-label="Board library panel">
            <h3>Inbox and library</h3>
            <input className="field" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter board library" />
            <ul>
              {candidates.map((entry) => {
                const Icon = TYPE_ICON[entry.type];
                return <li key={entry.id}>
                  <button className="project-board-library-item" draggable onDragStart={(e) => writeLibraryItemDrag(e.dataTransfer, entry)} onClick={() => addLibraryItem(entry)} title="Drag to position or click to add" aria-label={`Add ${entry.title}`}>
                    <Icon size={14} /> <span>{entry.title}</span> {entry.status === 'inbox' && <small>Inbox</small>} <Plus size={13} />
                  </button>
                </li>;
              })}
            </ul>
            {library.isError && <p className="text-faded">Could not load the library.</p>}
            {!library.isPending && !library.isError && !candidates.length && <p className="text-faded">No items to add.</p>}
          </aside>
        )}
      </div>
      {layout.unplaced.length > 0 && (
        <section className="project-board-tray" aria-label="Unplaced material">
          <h3>Unplaced <span>{layout.unplaced.length}</span></h3>
          <ul>
            {layout.unplaced.map((entry) => {
              const title = entry.alias ?? byKey.get(linkKey(entry.target))?.title ?? entry.target;
              return <li key={entry.target}>
                <button className="btn btn-sm btn-quiet" onClick={() => openCard(entry.target)}>{title}</button>
                <button className="btn btn-sm" aria-label={`Place ${title} in ${titleFor(entry.section)}`} onClick={() => {
                  const point = newCardPosition(layout, entry.section);
                  edit({ kind: 'move-card', target: entry.target, section: entry.section, point });
                  reveal(point);
                }}><Plus size={13} /> Place</button>
              </li>;
            })}
          </ul>
        </section>
      )}
      {form && <BoardForm form={form} names={layout.piles.map((pile) => pile.name)} onSave={saveForm} onClose={() => setForm(null)} />}
    </section>
  );
}

function BoardForm({ form, names, onSave, onClose }: { form: Form; names: string[]; onSave: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(form.kind === 'pile' ? form.name ?? '' : form.text ?? '');
  const [error, setError] = useState('');
  const title = form.kind === 'pile' ? (form.name ? 'Rename pile' : 'New pile') : (form.id ? 'Edit sticky note' : 'New sticky note');
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="project-board-dialog-overlay" />
        <Dialog.Content className="card project-board-dialog" aria-describedby={undefined}>
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-[20px]">{title}</Dialog.Title>
            <Dialog.Close className="btn btn-sm btn-quiet" aria-label="Close"><X size={16} /></Dialog.Close>
          </div>
          <form onSubmit={(event) => {
            event.preventDefault();
            const text = value.trim();
            if (!text) return;
            if (form.kind === 'pile' && names.some((name) => name !== form.name && name.toLowerCase() === text.toLowerCase())) {
              setError('A pile with that name already exists.');
              return;
            }
            onSave(text);
          }}>
            {form.kind === 'pile'
              ? <input autoFocus className="field" aria-label="Pile name" value={value} onChange={(e) => { setValue(e.target.value); setError(''); }} />
              : <textarea autoFocus className="field min-h-28" aria-label="Sticky note text" value={value} onChange={(e) => setValue(e.target.value)} />}
            {error && <p className="text-alert text-sm" role="alert">{error}</p>}
            <button className="btn btn-primary" disabled={!value.trim()}>Save</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
