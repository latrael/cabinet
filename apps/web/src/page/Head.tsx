// The top of a page: its picture, its kind, its stage and its title.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { Pencil } from 'lucide-react';
import { DAY_KIND, groupField } from '@cabinet/core/kinds';
import { iconOf } from '../lib/icons.ts';
import { printOf } from '../lib/pictures.ts';
import { openKindEditor } from '../lib/store.ts';
import { Menu } from '../ui/menus.tsx';
import { Button, optionColor, Pill, Picture, Tile } from '../ui/ui.tsx';
import { optionEntries } from './Fields.tsx';
import type { PageModel } from './model.ts';

/** The kind, as a pill. Pressing it makes the page another kind. */
export function KindMenu({ page }: { page: PageModel }) {
  const { kind, kinds } = page;
  const Icon = iconOf(kind.icon);
  return (
    <Menu
      entries={[
        { head: 'Make this' },
        ...kinds
          .filter((k) => k.id !== DAY_KIND || k.id === kind.id)
          .map((k) => ({ label: k.name, face: <Tile icon={k.icon} color={k.color} />, hint: k.id === kind.id ? '✓' : undefined, run: () => k.id !== kind.id && page.setKind(k.id) })),
        'line',
        { label: `Change what a ${kind.name.toLowerCase()} has`, icon: Pencil, run: () => openKindEditor(kind.id) },
      ]}
    >
      <button type="button" className={`ui-kind c-${kind.color}`} title="Change the kind" data-testid="kind">
        <Icon strokeWidth={1.8} aria-hidden />
        {kind.name}
      </button>
    </Menu>
  );
}

/** Where it stands (Active, Parked), for kinds that have stages. Without one yet, the fields have the place to pick it. */
export function StageMenu({ page }: { page: PageModel }) {
  const field = groupField(page.kind);
  const value = field && String(page.summary.fields?.[field.id] ?? '');
  if (!field || !value) return null;
  return (
    <Menu entries={optionEntries({ kind: page.kind, field, value, save: (v) => page.set({ [field.id]: v }) })}>
      <button type="button" className="pg-pick" aria-label={`${field.label}: ${value}`} data-testid="stage">
        <Pill name={value} color={optionColor(field, value)} />
      </button>
    </Menu>
  );
}

interface TitleProps {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
  /** `null` puts back the title it has. */
  onChange: (title: string | null) => void;
  onSave: () => void;
  onEnter: () => void;
}

/** The title wraps when it is long. Enter goes on to the text. */
export function TitleField({ ref, value, onChange, onSave, onEnter }: TitleProps) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el.parentElement!);
    return () => seen.disconnect();
  }, [ref, value]);
  return (
    <textarea
      ref={ref}
      className="pg-title"
      rows={1}
      value={value}
      placeholder="Untitled"
      aria-label="Title"
      data-testid="item-title"
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onBlur={onSave}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
          onEnter();
        } else if (e.key === 'Escape') onChange(null);
      }}
    />
  );
}

/** Across the top. While it is being moved, dragging or the arrow keys choose which part shows; Esc leaves it as it was (`null`). */
export function Cover({ src, y, moving, onMoved }: { src: string; y?: number; moving?: boolean; onMoved?: (y: number | null) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const drag = useRef<{ id: number; from: number; y: number; room: number } | null>(null);
  const now = at ?? y ?? printOf(src)?.y ?? 50;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moving) return;
    // After the menu that started it has closed and let go of the focus.
    const t = setTimeout(() => box.current?.focus(), 0);
    return () => {
      clearTimeout(t);
      setAt(null);
    };
  }, [moving]);
  if (!moving) return <Picture className="pg-cover" src={src} y={y} w={1600} />;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    const img = box.current?.querySelector('img');
    if (!img?.naturalWidth || (e.target as Element).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // How much of the picture is out of sight, above and below together.
    drag.current = { id: e.pointerId, from: e.clientY, y: now, room: (img.naturalHeight / img.naturalWidth) * img.clientWidth - img.clientHeight };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (d?.id !== e.pointerId || d.room <= 0) return;
    setAt(Math.round(Math.max(0, Math.min(100, d.y - ((e.clientY - d.from) / d.room) * 100))));
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowUp' ? -4 : e.key === 'ArrowDown' ? 4 : 0;
    if (by) {
      e.preventDefault();
      setAt(Math.max(0, Math.min(100, now + by)));
    } else if ((e.key === 'Enter' && e.target === box.current) || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onMoved?.(e.key === 'Enter' ? now : null);
    }
  };
  return (
    <div
      ref={box}
      className="pg-moving"
      tabIndex={0}
      role="slider"
      aria-label="Which part of the cover shows"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={key}
    >
      <Picture className="pg-cover" src={src} y={now} w={1600} />
      <span>
        Drag the picture up or down
        <Button onClick={() => onMoved?.(now)}>Done</Button>
      </span>
    </div>
  );
}
