// A kind's fields, each changed where it stands.
import { useRef, useState, type ReactNode } from 'react';
import { ArrowRight, AtSign, CalendarDays, ChartNoAxesColumnIncreasing, Hash, Link2, Minus, Pencil, Plus, TextCursorInput, TrendingUp, X, type LucideIcon } from 'lucide-react';
import { fieldList, groupField, linkTarget, parseProgress, type FieldValue, type Kind, type KindField } from '@cabinet/core/kinds';
import { linkKey } from '@cabinet/core/links';
import { dayTitle, isDay } from '@cabinet/core/days';
import { useLeaving } from '../lib/leaving.ts';
import { iconOf } from '../lib/icons.ts';
import { openKindEditor, openPalette, toast } from '../lib/store.ts';
import { Menu, type MenuEntry } from '../ui/menus.tsx';
import { IconButton, ItemChip, optionColor, Pill } from '../ui/ui.tsx';
import { readProgress, readUrl, shortUrl, withLink, withoutValue, type PageModel } from './model.ts';

// ------------------------------------------------------------ pieces

/** A label and what it says. */
export function Row({ icon: Icon, label, count, children, testid }: { icon: LucideIcon; label: string; count?: number; children: ReactNode; testid?: string }) {
  return (
    <section className="pg-field" data-testid={testid}>
      <h3>
        <Icon strokeWidth={1.8} aria-hidden />
        {label}
        {count !== undefined && <small>{count}</small>}
      </h3>
      <div className="pg-values">{children}</div>
    </section>
  );
}

interface GrowTextProps {
  value: string;
  label: string;
  placeholder?: string;
  onSave: (v: string) => void;
  autoFocus?: boolean;
  /** Left, saved or not. */
  onDone?: () => void;
}

/** Text to type in that is as big as what it says. Enter and leaving it save, Esc puts back what was there. */
function GrowText({ value, label, placeholder = 'Empty', onSave, autoFocus, onDone }: GrowTextProps) {
  const [typed, setTyped] = useState(value);
  const [was, setWas] = useState(value);
  const dropped = useRef(false);
  /** Saved already, and maybe not back yet. */
  const sent = useRef<string | null>(null);
  const keep = () => {
    const v = typed.trim();
    if (dropped.current || v === value.trim() || v === sent.current) return false;
    sent.current = v;
    onSave(v);
    return true;
  };
  // Going back or closing the page with the cursor still in it.
  useLeaving(keep);
  // It changed somewhere else, and nothing else was typed here.
  if (was !== value) {
    setWas(value);
    if (typed === was) setTyped(value);
  }
  return (
    <span className="pg-grow" data-text={typed || placeholder}>
      <textarea
        rows={1}
        cols={1}
        value={typed}
        placeholder={placeholder}
        aria-label={label}
        autoFocus={autoFocus}
        onChange={(e) => {
          sent.current = null;
          setTyped(e.target.value.replace(/\n/g, ' '));
        }}
        onBlur={() => {
          if (!keep()) setTyped(value);
          dropped.current = false;
          onDone?.();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          dropped.current = e.key === 'Escape';
          e.currentTarget.blur();
        }}
      />
    </span>
  );
}

// ------------------------------------------------------------ one field of each type

interface FieldProps {
  page: PageModel;
  field: KindField;
  value: FieldValue | undefined;
  save: (v: FieldValue | null) => void;
}

const shown = (v: FieldValue | undefined) => fieldList(v).join(', ');

/** What you can pick for a select field. The pill above the title has the same menu. */
export function optionEntries({ kind, field, value, save }: { kind: Kind; field: KindField; value: string; save: (v: string | null) => void }): MenuEntry[] {
  return [
    ...(field.options ?? []).map((o): MenuEntry => ({
      label: o.name,
      face: <span className={`pg-dot c-${o.color ?? 'gray'}`} />,
      hint: o.name.toLowerCase() === value.toLowerCase() ? '✓' : undefined,
      run: () => save(o.name),
    })),
    'line',
    !!value && { label: 'Clear', icon: X, run: () => save(null) },
    { label: 'Change the choices', icon: Pencil, run: () => openKindEditor(kind.id) },
  ];
}

function SelectField({ page, field, value, save }: FieldProps) {
  const v = shown(value);
  return (
    <Menu entries={optionEntries({ kind: page.kind, field, value: v, save })}>
      <button type="button" className={v ? 'pg-pick' : 'pg-pick pg-empty'} aria-label={`${field.label}: ${v || 'empty'}`}>
        {v ? <Pill name={v} color={optionColor(field, v)} /> : 'Empty'}
      </button>
    </Menu>
  );
}

const inWords = (v: string) => (isDay(v.slice(0, 10)) ? dayTitle(v.slice(0, 10)) : v);

function DateField({ field, value, save }: FieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const v = shown(value);
  /** Being typed: the year comes in a digit at a time, and is the year 2 before it is 2026. */
  const [half, setHalf] = useState<string | null>(null);
  const type = (next: string) => {
    const unfinished = next < '1000' && document.activeElement === input.current;
    setHalf(unfinished ? next : null);
    if (!unfinished) save(next || null);
  };
  const open = () => {
    try {
      input.current?.showPicker();
    } catch {
      input.current?.focus();
    }
  };
  return (
    <span className="pg-date">
      <button type="button" className={v ? 'pg-val' : 'pg-val pg-empty'} aria-label={`${field.label}: ${v ? inWords(v) : 'empty'}`} onClick={open}>
        {v ? inWords(v) : 'Empty'}
      </button>
      <input
        ref={input}
        type="date"
        tabIndex={-1}
        aria-label={field.label}
        value={half ?? (isDay(v.slice(0, 10)) ? v.slice(0, 10) : '')}
        onChange={(e) => type(e.target.value)}
        onBlur={() => {
          if (half === '') save(null);
          setHalf(null);
        }}
      />
      {v && <IconButton className="pg-mini" icon={X} label={`Clear ${field.label}`} onClick={() => save(null)} />}
    </span>
  );
}

function UrlField({ field, value, save }: FieldProps) {
  const [editing, setEditing] = useState(false);
  const v = shown(value);
  const url = readUrl(v);
  if (!v || !url || editing) {
    return (
      <GrowText
        key={String(editing)}
        value={v}
        label={field.label}
        autoFocus={editing}
        onDone={() => setEditing(false)}
        onSave={(typed) => {
          const next = typed ? readUrl(typed) : null;
          if (typed && !next) return toast(`“${typed}” isn’t a web address`, { tone: 'error' });
          save(next);
        }}
      />
    );
  }
  return (
    <span className="pg-url">
      <a className="pg-val" href={url} target="_blank" rel="noreferrer" title={url}>
        {shortUrl(url)}
      </a>
      <IconButton className="pg-mini" icon={Pencil} label={`Change ${field.label}`} onClick={() => setEditing(true)} />
    </span>
  );
}

function NumberField({ field, value, save }: FieldProps) {
  return (
    <GrowText
      value={shown(value)}
      label={field.label}
      onSave={(typed) => {
        const n = Number(typed.replace(/\s/g, '').replace(',', '.'));
        if (typed && !Number.isFinite(n)) return toast(`“${typed}” isn’t a number`, { tone: 'error' });
        save(typed ? n : null);
      }}
    />
  );
}

function ProgressField({ field, value, save }: FieldProps) {
  const [typing, setTyping] = useState(false);
  const at = parseProgress(value);
  if (!at || typing) {
    return (
      <GrowText
        key={String(typing)}
        value={shown(value)}
        label={field.label}
        placeholder="0 of 12"
        autoFocus={typing}
        onDone={() => setTyping(false)}
        onSave={(typed) => {
          const next = typed ? readProgress(typed) : null;
          if (typed && !next) return toast('Write it like 4 of 12', { tone: 'error' });
          save(next);
        }}
      />
    );
  }
  const [done, total] = at;
  const step = (by: number) => save(`${Math.max(0, Math.min(total, done + by))}/${total}`);
  return (
    <div className="pg-progress">
      <div>
        <button type="button" className="pg-val" onClick={() => setTyping(true)} title="Change">
          {done} of {total}
        </button>
        <IconButton className="pg-mini" icon={Minus} label={`${field.label}: one less`} disabled={done === 0} onClick={() => step(-1)} />
        <IconButton className="pg-mini" icon={Plus} label={`${field.label}: one more`} disabled={done === total} onClick={() => step(1)} />
      </div>
      {total <= 24 ? (
        <span className="pg-ticks" aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <i key={i} data-on={i < done || undefined} />
          ))}
        </span>
      ) : (
        <span className="pg-bar" aria-hidden>
          <i style={{ width: `${(done / total) * 100}%` }} />
        </span>
      )}
    </div>
  );
}

function ItemsField({ page, field, value }: FieldProps) {
  const links = page.it.data!.outgoing;
  const list = fieldList(value);
  const change = (fn: (v: FieldValue | undefined) => string[] | null) => page.set((now) => ({ [field.id]: fn(now[field.id] as FieldValue | undefined) }));
  return (
    <>
      {list.map((v) => {
        const target = linkTarget(v);
        const item = target === null ? undefined : links.find((l) => l.item && linkKey(l.target) === linkKey(target))?.item;
        const name = item?.title ?? target ?? v;
        return (
          <span key={v} className="pg-chip">
            {item ? (
              <ItemChip item={item} />
            ) : (
              <span className="ui-chip" data-missing={target !== null || undefined} title={target === null ? undefined : 'Nothing in the library has this name'}>
                <span>{name}</span>
              </span>
            )}
            <button type="button" aria-label={`Remove ${name}`} title="Remove" onClick={() => change((now) => withoutValue(now, v))}>
              <X aria-hidden />
            </button>
          </span>
        );
      })}
      <IconButton
        className="pg-mini"
        icon={Plus}
        label={`Add to ${field.label}`}
        onClick={() => openPalette({ kind: field.kind, pick: { title: `Add to ${field.label}`, onPick: (item) => change((now) => withLink(now, item.slug)) } })}
      />
    </>
  );
}

const ICONS: Record<KindField['type'], LucideIcon> = { text: TextCursorInput, select: TrendingUp, date: CalendarDays, url: Link2, number: Hash, progress: ChartNoAxesColumnIncreasing, items: AtSign };

function iconFor(field: KindField, kinds: Kind[]): LucideIcon {
  const kind = field.type === 'items' && kinds.find((k) => k.id === field.kind);
  if (kind) return iconOf(kind.icon);
  return field.type === 'text' && /\b(next|step)\b/i.test(`${field.id} ${field.label}`) ? ArrowRight : ICONS[field.type];
}

const EDITORS: Record<Exclude<KindField['type'], 'text'>, (p: FieldProps) => ReactNode> = {
  select: SelectField,
  date: DateField,
  url: UrlField,
  number: NumberField,
  progress: ProgressField,
  items: ItemsField,
};

export function KindFields({ page }: { page: PageModel }) {
  return page.kind.fields.map((field) => {
    const value = page.summary.fields?.[field.id];
    const save = (v: FieldValue | null) => page.set({ [field.id]: v });
    const Edit = field.type === 'text' ? null : EDITORS[field.type];
    return (
      <Row key={`${page.item.id} ${field.id}`} icon={iconFor(field, page.kinds)} label={field.label}>
        {Edit ? <Edit page={page} field={field} value={value} save={save} /> : <GrowText value={shown(value)} label={field.label} onSave={(v) => save(v || null)} />}
      </Row>
    );
  });
}

/** What the fields say, on one line, for when they are folded. */
export function fieldsInShort(page: PageModel): string {
  const stage = groupField(page.kind)?.id;
  const links = page.it.data!.outgoing;
  const name = (v: string) => {
    const t = linkTarget(v);
    return (t && links.find((l) => l.item && linkKey(l.target) === linkKey(t))?.item?.title) || t || v;
  };
  return page.kind.fields
    .filter((f) => f.id !== stage)
    .flatMap((f) => {
      const v = page.summary.fields?.[f.id];
      const at = f.type === 'progress' && parseProgress(v);
      if (at) return [`${at[0]} of ${at[1]}`];
      return fieldList(v).map((s) => (f.type === 'items' ? name(s) : f.type === 'date' ? inWords(s) : f.type === 'url' ? shortUrl(s) : s));
    })
    .join(', ');
}
