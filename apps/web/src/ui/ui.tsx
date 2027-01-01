// The small pieces everything is made of: faces, pills, tags, links to items, checkboxes, buttons. Styles in ui.css.
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check as CheckIcon, type LucideIcon } from 'lucide-react';
import { COLORS, type Color, type FieldOption, type Kind, type KindField } from '@cabinet/core/kinds';
import type { Ref } from '@cabinet/core/layout';
import type { ItemSummary } from '@cabinet/core/types';
import { changeTask, useKinds, type TaskView } from '../lib/base.ts';
import { itemInfo, RefLink, type RefInfo } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { pictureUrl, printOf } from '../lib/pictures.ts';
import { openPalette } from '../lib/store.ts';
import './ui.css';

// ------------------------------------------------------------ faces

type Size = 'xs' | 'sm' | 'md' | 'lg';
const PIXELS: Record<Size, number> = { xs: 30, sm: 36, md: 44, lg: 56 };

/** An icon on a small square in its colour. */
export function Tile({ icon, color, size = 'sm' }: { icon: string; color: Color; size?: Size }) {
  const Icon = iconOf(icon);
  return (
    <span className={`ui-tile c-${color}`} data-size={size} aria-hidden>
      <Icon strokeWidth={1.8} />
    </span>
  );
}

/** What stands for something in a list: its picture when it has one, or else its kind's icon. */
export function Face({ info, size = 'sm' }: { info: Pick<RefInfo, 'icon' | 'color' | 'cover'>; size?: Size }) {
  if (!info.cover) return <Tile icon={info.icon} color={info.color} size={size} />;
  return (
    <span className="ui-tile" data-size={size} data-picture aria-hidden>
      <img src={pictureUrl(info.cover, PIXELS[size] * 2)} alt="" loading="lazy" draggable={false} />
    </span>
  );
}

/** A picture that fills its box: an attachment, a web address or a print. `y` says which part shows, 0 (top) to 100. */
export function Picture({ src, w = 960, y, className = '', style }: { src: string; w?: number; y?: number; className?: string; style?: CSSProperties }) {
  const print = printOf(src);
  return (
    <span className={`ui-picture ${className}`} style={style}>
      <img src={pictureUrl(src, w)} alt={print ? `${print.title}, ${print.by}` : ''} loading="lazy" draggable={false} style={{ objectPosition: `50% ${y ?? print?.y ?? 50}%` }} />
    </span>
  );
}

// ------------------------------------------------------------ labels

export function KindPill({ kind, onClick, title }: { kind: Kind; onClick?: () => void; title?: string }) {
  const Icon = iconOf(kind.icon);
  const inside = (
    <>
      <Icon strokeWidth={1.8} aria-hidden />
      {kind.name}
    </>
  );
  return onClick ? (
    <button type="button" className={`ui-kind c-${kind.color}`} onClick={onClick} title={title}>
      {inside}
    </button>
  ) : (
    <span className={`ui-kind c-${kind.color}`} title={title}>
      {inside}
    </span>
  );
}

/** The colour of a choice in a select field. One that isn't in the list any more is gray. */
export const optionColor = (field: Pick<KindField, 'options'> | undefined, name: string): Color => field?.options?.find((o) => o.name.toLowerCase() === name.toLowerCase())?.color ?? 'gray';

export function Pill({ name, color = 'gray', size }: FieldOption & { size?: 'sm' }) {
  return (
    <span className={`ui-pill c-${color}`} data-size={size}>
      {name}
    </span>
  );
}

const TAG_COLORS = COLORS.filter((c) => c !== 'gray' && c !== 'red');
/** The same tag always has the same colour. */
export function tagColor(tag: string): Color {
  let h = 7;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}
/** A tag. Pressing it searches for everything that has it. `plain`: only the label, inside something that is a link already. */
export function Tag({ tag, plain }: { tag: string; plain?: boolean }) {
  const cls = `ui-tag c-${tagColor(tag)}`;
  if (plain) return <span className={cls}>{tag}</span>;
  return (
    <button type="button" className={cls} onClick={() => openPalette({ text: `#${tag} ` })} title={`Everything tagged ${tag}`}>
      {tag}
    </button>
  );
}

// ------------------------------------------------------------ links to items

/** A link to an item in a small box. */
export function ItemChip({ item, onGo }: { item: ItemSummary; onGo?: () => void }) {
  const info = itemInfo(item, useKinds());
  return (
    <RefLink to={info.ref} item={item} className="ui-chip" title={item.title} onGo={onGo}>
      <Tile icon={info.icon} color={info.color} size="xs" />
      <span>{info.title}</span>
    </RefLink>
  );
}

/** A link to an item inside a sentence: its kind's icon and its underlined name. */
export function Mention({ item, label, onGo }: { item: ItemSummary; label?: string; onGo?: () => void }) {
  const info = itemInfo(item, useKinds());
  return (
    <RefLink to={info.ref} item={item} className="ui-mention" onGo={onGo}>
      <Tile icon={info.icon} color={info.color} />
      <u>{label ?? info.title}</u>
    </RefLink>
  );
}

// ------------------------------------------------------------ buttons

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  /** Read out and shown when the pointer rests on it. */
  label: string;
  /** A switch: on or off. */
  on?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}
export function IconButton({ icon: Icon, label, on, className = '', children, ...rest }: IconButtonProps) {
  return (
    <button type="button" title={label} {...rest} className={`ui-icon ${className}`} aria-label={label} aria-pressed={on}>
      <Icon strokeWidth={1.8} aria-hidden />
      {children}
    </button>
  );
}

/** A raised button. `tone="dark"` for the one thing to do on a page. */
export function Button({ icon: Icon, tone, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; tone?: 'dark'; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <button type="button" {...rest} className={`ui-button ${className}`} data-tone={tone}>
      {Icon && <Icon strokeWidth={1.8} aria-hidden />}
      {children}
    </button>
  );
}

export function Check({ on, label, round, onChange, ...rest }: { on: boolean; label: string; round?: boolean; onChange: (on: boolean) => void } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'>) {
  return (
    <button
      type="button"
      {...rest}
      className="ui-check"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      data-round={round || undefined}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onChange(!on);
      }}
    >
      <CheckIcon strokeWidth={3} aria-hidden />
    </button>
  );
}
/** The checkbox of a task. */
export function TaskCheck({ task, round }: { task: TaskView; round?: boolean }) {
  const qc = useQueryClient();
  return <Check on={task.done} round={round} label={task.text} onChange={(done) => void changeTask(qc, task, { done })} />;
}

/** One of a few, side by side. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: ReadonlyArray<{ value: T; label: string; icon?: LucideIcon; /** Only the icon; the label is read out. */ bare?: boolean }>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="ui-seg" role="group" aria-label={label}>
      {options.map(({ value: v, label: l, icon: Icon, bare }) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} aria-label={bare ? l : undefined} title={bare ? l : undefined}>
          {Icon && <Icon strokeWidth={1.8} aria-hidden />}
          {!bare && l}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ui-empty">
      <b>{title}</b>
      {children}
    </div>
  );
}

/** A line of a list: a face and a name, as a link. */
export function RefRow({ info, className = '', children, onGo }: { info: RefInfo; className?: string; children?: ReactNode; onGo?: () => void }) {
  return (
    <RefLink to={info.ref as Ref} item={info.item} className={className} title={info.title} onGo={onGo}>
      <Face info={info} />
      <span className="ui-name">{info.title}</span>
      {children}
    </RefLink>
  );
}
