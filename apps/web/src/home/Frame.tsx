// What every block on Home sits in: its title, and while arranging its outline, its tools and its lower edge.
import { createContext, useContext, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { GripVertical, X, type LucideIcon } from 'lucide-react';
import type { HomeBlock, Ref } from '@cabinet/core/layout';
import { RefLink } from '../lib/go.tsx';
import { clamp } from '../lib/panel.ts';
import { IconButton } from '../ui/ui.tsx';
import { HEIGHT, patch, type Op } from './ops.ts';
import { slide } from './slide.ts';

/** What is being dragged: a block that is there, or one from the tray that is still to be made. */
export interface Carried {
  name: string;
  icon?: LucideIcon;
  id?: string;
  make?: () => HomeBlock;
}

export interface Arrange {
  on: boolean;
  change: (op: Op) => void;
  /** Show a change without saving it, while something is dragged. Without one Home goes back to how it was. */
  draft: (op?: Op) => void;
  carry: (e: PointerEvent<HTMLElement>, what: Carried) => void;
  step: (id: string, name: string, key: string) => boolean;
  remove: (id: string, name: string) => void;
}

export const ArrangeContext = createContext<Arrange | null>(null);
export const useArrange = () => useContext(ArrangeContext)!;

interface FrameProps {
  block: HomeBlock;
  /** What it is called in its tools, and when it has nothing to show. */
  name: string;
  /** Shown over it, and can be changed while arranging. */
  title?: string;
  /** What pressing the title opens. */
  to?: Ref;
  icon?: LucideIcon;
  /** At the end of the title's line. */
  aside?: ReactNode;
  /** There is nothing to show: it stays away, and while arranging says this. `true` while that isn't known yet. */
  empty?: string | boolean;
  /** Its own tools. */
  tools?: ReactNode;
  /** What is in it can be used while arranging. */
  live?: boolean;
  /** Its height can be changed by its lower edge. */
  height?: number;
  className?: string;
  children?: ReactNode;
}

export function Frame({ block, name, title, to, icon: Icon, aside, empty, tools, live, height, className = '', children }: FrameProps) {
  const arrange = useArrange();
  const { on } = arrange;
  if (empty && !on) return null;
  const head = title ?? (empty ? name : undefined);
  return (
    <section className={`hm-block ${className}`} data-block={block.id} data-type={block.type} data-empty={!!empty || undefined} aria-label={head ?? name}>
      {on && (
        <div className="hm-tools" role="group" aria-label={name}>
          <IconButton
            className="hm-grip"
            icon={GripVertical}
            label={`Move ${name}`}
            title="Drag to move, or use the arrow keys"
            onPointerDown={(e) => arrange.carry(e, { id: block.id, name, icon: Icon })}
            onKeyDown={(e) => {
              if (arrange.step(block.id, name, e.key)) e.preventDefault();
            }}
          />
          {tools}
          <IconButton icon={X} label={`Remove ${name}`} title="Remove" onClick={() => arrange.remove(block.id, name)} />
        </div>
      )}
      {head !== undefined && (
        <header className="hm-head">
          <h2>
            {Icon && <Icon strokeWidth={1.8} aria-hidden />}
            {on && title !== undefined ? <TitleField block={block} title={title} name={name} /> : to && !on ? <RefLink to={to}>{head}</RefLink> : head}
          </h2>
          {!on && aside}
        </header>
      )}
      {empty ? (
        typeof empty === 'string' && <p className="hm-none">{empty}</p>
      ) : (
        <div className="hm-body" inert={on && !live}>
          {children}
        </div>
      )}
      {empty && live && children}
      {on && !empty && height !== undefined && <LowerEdge id={block.id} name={name} height={height} />}
    </section>
  );
}

function TitleField({ block, title, name }: { block: HomeBlock; title: string; name: string }) {
  const { change } = useArrange();
  return (
    <input
      key={title}
      className="hm-title"
      defaultValue={title}
      aria-label={`Title of ${name}`}
      placeholder={name}
      maxLength={80}
      spellCheck={false}
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next !== title) change(patch(block.id, { title: next || undefined }));
        if (!next) e.target.value = title;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = title;
        else if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}

function LowerEdge({ id, name, height }: { id: string; name: string; height: number }) {
  const { change, draft } = useArrange();
  const to = (h: number): Op => patch(id, { height: Math.round(clamp(h, ...HEIGHT)) });
  return (
    <div
      className="hm-edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Height of ${name}`}
      aria-valuenow={height}
      aria-valuemin={HEIGHT[0]}
      aria-valuemax={HEIGHT[1]}
      tabIndex={0}
      title="Drag to resize"
      onPointerDown={(e) => {
        let op: Op | undefined;
        slide(e, {
          move: ({ dy }) => draft((op = to(height + dy))),
          end: (kept) => {
            if (kept && op) change(op);
            draft();
          },
        });
      }}
      onKeyDown={(e: KeyboardEvent) => {
        const by = { ArrowDown: 12, ArrowUp: -12 }[e.key];
        if (!by) return;
        e.preventDefault();
        change(to(height + by * (e.shiftKey ? 4 : 1)));
      }}
    />
  );
}
