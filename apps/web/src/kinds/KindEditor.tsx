import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, ChevronRight, CircleDot, Files, Hash, Link2, LoaderCircle, Plus, Search, Trash2, Type, X, type LucideIcon } from 'lucide-react';
import { cleanKinds, COLORS, fieldList, FIELD_TYPES, NOTE_KIND, type Color, type FieldType, type Kind } from '@cabinet/core/kinds';
import { ITEM_TYPES } from '@cabinet/core/types';
import { ApiError } from '../lib/api.ts';
import { changeHome } from '../home/save.ts';
import { changePins, kindsQuery, ofKindQuery, saveKinds, setFrontmatter, today, useKindsView, usePins, type KindsView } from '../lib/base.ts';
import { afterDialog } from '../lib/focus.ts';
import { useHere } from '../lib/go.tsx';
import { KIND_ICONS } from '../lib/icons.ts';
import { setUi, toast, useUi } from '../lib/store.ts';
import { Menu } from '../ui/menus.tsx';
import { Button, Check, IconButton, Tile } from '../ui/ui.tsx';
import { draftOf, emptyDraft, folderOf, isFixed, kindFrom, moved, newKey, pluralOf, problemsOf, renamedOptions, renameInHome, renameInSearch, STARTERS, starterDraft, withKind, type Draft, type DraftField, type DraftOption } from './draft.ts';
import './editor.css';

/** Change a kind, or make a new one. Opened with `openKindEditor`. */
export function KindEditor() {
  const id = useUi((s) => s.kindEditor);
  const { data } = useQuery({ ...kindsQuery, enabled: !!id });
  const close = () => setUi({ kindEditor: null });
  const kind = data?.kinds.find((k) => k.id === id);
  // Something typed isn't lost to a click next to the window.
  const changed = useRef(false);
  if (!id || !data || (id !== 'new' && !kind)) return null;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="kd-ed-veil" />
        <Dialog.Content
          className="kd-ed"
          aria-describedby={undefined}
          data-testid="kind-editor"
          onInteractOutside={(e) => changed.current && e.preventDefault()}
          onOpenAutoFocus={(e) => {
            // A new one starts in its name. For one that is there already no field is the obvious one.
            if (!kind) return;
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={afterDialog}
        >
          <Editor key={id} kind={kind} now={data} close={close} onChanged={(v) => (changed.current = v)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const TYPES: Record<FieldType, { label: string; icon: LucideIcon }> = {
  text: { label: 'Text', icon: Type },
  select: { label: 'Choice', icon: CircleDot },
  date: { label: 'Date', icon: CalendarDays },
  url: { label: 'Link', icon: Link2 },
  number: { label: 'Number', icon: Hash },
  progress: { label: 'Progress', icon: LoaderCircle },
  items: { label: 'Pages', icon: Files },
};

function Editor({ kind, now, close, onChanged }: { kind?: Kind; now: KindsView; close: () => void; onChanged: (changed: boolean) => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const here = useHere();
  const pins = usePins();
  const { counts } = useKindsView();
  /** The kinds as they were when this opened. Saving says so, and hears it when they changed since. */
  const [base, setBase] = useState({ kinds: now.kinds, hash: now.hash });
  const [draft, setDraft] = useState<Draft>(() => (kind ? draftOf(kind) : emptyDraft(now.kinds)));
  const others = base.kinds.filter((k) => k.id !== draft.id);
  /** The kind it comes before, or null at the end. New ones go before the notes. */
  const [before, setBefore] = useState<string | null>(() => (kind ? (now.kinds[now.kinds.indexOf(kind) + 1]?.id ?? null) : NOTE_KIND));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState(false);
  /** A new one needs a name, an icon and a colour. The rest is there when you want it. */
  const [more, setMore] = useState(!!kind);
  /** What was added last has the cursor. */
  const [fresh, setFresh] = useState(0);
  const form = useRef<HTMLFormElement>(null);

  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    onChanged(true);
  };
  const problems = tried ? problemsOf(draft, base.kinds) : null;
  const selects = draft.fields.filter((f) => f.type === 'select');

  useEffect(() => {
    if (problems) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    // Only when Save was pressed, not while it is being put right.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tried]);

  // ------------------------------------------------------------ saving

  const failed = async (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) {
      const next = await qc.fetchQuery({ ...kindsQuery, staleTime: 0 });
      setBase({ kinds: next.kinds, hash: next.hash });
      setMessage('Your kinds were changed somewhere else meanwhile. This goes on top of that: press it again to save.');
    } else setMessage(`Couldn’t save that: ${(e as Error).message}`);
    setBusy(false);
  };

  const put = async (kinds: Kind[]) => {
    // The same check the server does, so nothing is sent that it would refuse.
    const saved = await saveKinds(cleanKinds(kinds, ITEM_TYPES), base.hash);
    qc.setQueryData<KindsView>(kindsQuery.queryKey, (v) => v && { ...v, ...saved });
  };

  /** Items say the choice by its name, so a new name goes to them too. */
  const carryOver = async (id: string, renames: ReturnType<typeof renamedOptions>) => {
    if (!renames.length) return;
    changeHome(qc, renameInHome(id, renames));
    if (pins.pins.some((p) => p.startsWith('search:'))) {
      const search = (p: string) => (p.startsWith('search:') ? `search:${renameInSearch(p.slice('search:'.length), kind!, base.kinds, renames, today())}` : p);
      void changePins(qc, (all) => all.map(search));
    }
    const items = await qc.fetchQuery({ ...ofKindQuery(id), staleTime: 0 });
    for (const item of items) {
      const change: Record<string, unknown> = {};
      for (const field of new Set(renames.map((r) => r.field))) {
        const says = item.fields?.[field];
        const next = fieldList(says).map((v) => renames.find((r) => r.field === field && r.from.toLowerCase() === v.toLowerCase())?.to ?? v);
        if (next.some((v, i) => v !== fieldList(says)[i])) change[field] = Array.isArray(says) ? next : next[0];
      }
      if (Object.keys(change).length) await setFrontmatter(item.id, change);
    }
  };

  const save = async () => {
    setMessage('');
    setTried(true);
    const wrong = problemsOf(draft, base.kinds);
    if (wrong?.plural || wrong?.folder) setMore(true);
    if (wrong) return form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    setBusy(true);
    const next = kindFrom(draft, base.kinds.find((k) => k.id === draft.id));
    try {
      await put(withKind(base.kinds, next, before));
    } catch (e) {
      return void failed(e);
    }
    close();
    if (!draft.id) void navigate({ to: '/k/$kind', params: { kind: next.id }, search: {} });
    carryOver(next.id, renamedOptions(draft)).catch((e: Error) => toast(`Saved, but some of your ${next.plural.toLowerCase()} still have the old name: ${e.message}`, { tone: 'error', ms: 8000 }));
  };

  const remove = async () => {
    setMessage('');
    setBusy(true);
    try {
      await put(others);
    } catch (e) {
      return void failed(e);
    }
    close();
    const ref = `kind:${draft.id}`;
    if (pins.isPinned(ref)) void pins.toggle(ref);
    if (here === ref) void navigate({ to: '/library' });
    toast(`${draft.plural || draft.name} is gone. What was in it is with your notes.`);
  };

  // ------------------------------------------------------------ fields

  const setField = (key: number, patch: Partial<DraftField>) => set({ fields: draft.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)) });
  const addField = () => {
    const key = newKey();
    setFresh(key);
    set({ fields: [...draft.fields, { key, label: '', type: 'text', options: [] }] });
  };
  const addOption = (f: DraftField) => {
    const key = newKey();
    setFresh(key);
    const color = COLORS.find((c) => !f.options.some((o) => o.color === c)) ?? 'gray';
    return [...f.options, { key, name: '', color }];
  };
  const setType = (f: DraftField, type: FieldType) => {
    const choice = type === 'select';
    set({
      fields: draft.fields.map((x) => (x.key === f.key ? { ...x, type, options: choice && !x.options.length ? addOption(x) : x.options } : x)),
      // The first choice there is, is what you would want it grouped by.
      groupBy: choice && !selects.length ? f.key : f.key === draft.groupBy && !choice ? undefined : draft.groupBy,
    });
  };

  const next = before === null ? -1 : others.findIndex((k) => k.id === before);
  const at = next < 0 ? others.length : next;
  const step = (to: number) => {
    setBefore(others[to]?.id ?? null);
    onChanged(true);
  };
  const grouped = selects.find((f) => f.key === draft.groupBy);
  const n = counts[draft.id ?? ''] ?? 0;

  return (
    <form
      ref={form}
      className="kd-ed-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <header>
        <Dialog.Title>{kind ? 'Edit kind' : 'New kind'}</Dialog.Title>
        <Dialog.Close asChild>
          <IconButton icon={X} label="Close" />
        </Dialog.Close>
      </header>
      <div className="kd-ed-body">
        {!kind && (
          <div className="kd-ed-starters" role="group" aria-label="Start from">
            {STARTERS.filter((s) => !base.kinds.some((k) => k.name.toLowerCase() === s.name.toLowerCase())).map((s) => (
              <button key={s.name} type="button" aria-pressed={draft.name === s.name && draft.icon === s.icon} onClick={() => set(starterDraft(s, base.kinds))}>
                <Tile icon={s.icon} color={s.color} />
                {s.name}
              </button>
            ))}
          </div>
        )}

        <div className="kd-ed-name">
          <Tile icon={draft.icon} color={draft.color} size="lg" />
          <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="What is one of them called?" aria-label="Name" aria-invalid={!!problems?.name} maxLength={40} autoFocus={!kind} />
        </div>
        <Problem text={problems?.name} />

        <Line label="Colour">
          <div className="kd-ed-colors" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => (
              <Swatch key={c} color={c} on={draft.color === c} onPick={() => set({ color: c })} />
            ))}
          </div>
        </Line>
        <Line label="Icon" top>
          <IconGrid value={draft.icon} color={draft.color} onPick={(icon) => set({ icon })} />
        </Line>
        <Line label="Fields" top>
          <div className="kd-ed-fields">
            {draft.fields.map((f, i) => (
              <Sortable key={f.key} name={f.label || 'field'} index={i} group="fields" onMove={(from, to) => set({ fields: moved(draft.fields, from, to) })}>
                <div className="kd-ed-field">
                  <Menu entries={FIELD_TYPES.map((t) => ({ label: TYPES[t].label, icon: TYPES[t].icon, hint: t === f.type ? '✓' : undefined, run: () => setType(f, t) }))}>
                    <TypeButton is={f.type} of={f.label} />
                  </Menu>
                  <input className="kd-ed-input" value={f.label} onChange={(e) => setField(f.key, { label: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), f.label.trim() && addField())} placeholder="Name of the field" aria-label="Name of the field" aria-invalid={!!problems?.fields[f.key]} maxLength={60} autoFocus={f.key === fresh} />
                  {f.type === 'items' && (
                    <Menu entries={[{ label: 'Anything', hint: f.kind ? undefined : '✓', run: () => setField(f.key, { kind: undefined }) }, 'line', ...base.kinds.map((k) => ({ label: k.plural, face: <Tile icon={k.icon} color={k.color} />, hint: f.kind === k.id ? '✓' : undefined, run: () => setField(f.key, { kind: k.id }) }))]}>
                      <button type="button" className="kd-ed-pick" aria-label="Which pages">
                        {base.kinds.find((k) => k.id === f.kind)?.plural ?? 'Anything'}
                        <ChevronDown strokeWidth={1.8} aria-hidden />
                      </button>
                    </Menu>
                  )}
                  <IconButton icon={X} label={`Remove ${f.label || 'this field'}`} onClick={() => set({ fields: draft.fields.filter((x) => x.key !== f.key), groupBy: f.key === draft.groupBy ? selects.find((x) => x.key !== f.key)?.key : draft.groupBy })} />
                </div>
                {f.type === 'select' && <Options field={f} fresh={fresh} onChange={(options) => setField(f.key, { options })} onAdd={() => setField(f.key, { options: addOption(f) })} />}
                <Problem text={problems?.fields[f.key]} />
              </Sortable>
            ))}
            <button type="button" className="kd-ed-add" onClick={addField}>
              <Plus strokeWidth={1.8} aria-hidden />
              Add a field
            </button>
            {!draft.fields.length && <p>Something each of them has: a stage, a date, a link, other pages.</p>}
          </div>
        </Line>

        {selects.length > 0 && (
          <Line label="Grouped by" hint="The columns of its board">
            <Menu entries={[...selects.map((f) => ({ label: f.label || 'A field without a name', hint: f.key === draft.groupBy ? '✓' : undefined, run: () => set({ groupBy: f.key }) })), 'line', { label: 'Nothing', hint: grouped ? undefined : '✓', run: () => set({ groupBy: undefined }) }]}>
              <button type="button" className="kd-ed-pick" aria-label="Grouped by">
                {grouped ? grouped.label || 'A field without a name' : 'Nothing'}
                <ChevronDown strokeWidth={1.8} aria-hidden />
              </button>
            </Menu>
          </Line>
        )}
        {more ? (
          <>
            <Line label="Plural" hint="In the sidebar and over the list">
              <input className="kd-ed-input" value={draft.plural} onChange={(e) => set({ plural: e.target.value })} placeholder={pluralOf(draft.name) || 'Recipes'} aria-label="Plural" aria-invalid={!!problems?.plural} maxLength={40} />
              <Problem text={problems?.plural} />
            </Line>
            <Line label="Pictures">
              <label className="kd-ed-check">
                <Check on={draft.covers} label="A print on each one until it has its own picture" onChange={(covers) => set({ covers })} />
                <span>A print on each one until it has its own picture</span>
              </label>
            </Line>
            <Line label="Folder" hint="Where new ones are kept">
              <input className="kd-ed-input" value={draft.folder} onChange={(e) => set({ folder: e.target.value })} placeholder={draft.id ? 'None' : folderOf(draft) || 'Recipes'} aria-label="Folder for new ones" aria-invalid={!!problems?.folder} maxLength={80} />
              <Problem text={problems?.folder} />
            </Line>
            <Line label="Place">
              <div className="kd-ed-place">
                <span>{at > 0 ? `After ${others[at - 1].plural}` : 'First in the sidebar'}</span>
                <IconButton icon={ArrowUp} label="Move up" disabled={at <= 0} onClick={() => step(at - 1)} />
                <IconButton icon={ArrowDown} label="Move down" disabled={at >= others.length} onClick={() => step(at + 1)} />
              </div>
            </Line>
          </>
        ) : (
          <button type="button" className="kd-ed-more" aria-expanded={false} onClick={() => setMore(true)}>
            <ChevronRight strokeWidth={1.8} aria-hidden />
            Plural, pictures, folder and place
          </button>
        )}
      </div>
      {message && (
        <p className="kd-ed-message" role="alert">
          {message}
        </p>
      )}
      {removing ? (
        <footer>
          <p>
            {n ? `${n === 1 ? 'The one you have stays and becomes a note' : `All ${n} stay and become notes`} again.` : 'There is nothing in it.'} Remove it?
          </p>
          <Button onClick={() => setRemoving(false)}>Keep it</Button>
          <Button className="kd-ed-danger" disabled={busy} onClick={() => void remove()}>
            Remove {draft.plural || draft.name}
          </Button>
        </footer>
      ) : (
        <footer>
          {kind && !isFixed(draft) && (
            <button type="button" className="kd-ed-remove" onClick={() => setRemoving(true)}>
              <Trash2 strokeWidth={1.8} aria-hidden />
              Remove this kind
            </button>
          )}
          <Dialog.Close asChild>
            <Button>Cancel</Button>
          </Dialog.Close>
          <Button tone="dark" type="submit" disabled={busy}>
            Save
          </Button>
        </footer>
      )}
    </form>
  );
}

// ------------------------------------------------------------ pieces

function Line({ label, hint, top, children }: { label: string; hint?: string; top?: boolean; children: ReactNode }) {
  return (
    <div className="kd-ed-line" data-top={top || undefined}>
      <span title={hint}>{label}</span>
      <div>{children}</div>
    </div>
  );
}

const Problem = ({ text }: { text?: string }) =>
  text ? (
    <p className="kd-ed-problem" role="alert">
      {text}
    </p>
  ) : null;

const Swatch = ({ color, on, onPick }: { color: Color; on: boolean; onPick: () => void }) => (
  <button type="button" role="radio" aria-checked={on} className={`kd-ed-swatch c-${color}`} aria-label={color[0].toUpperCase() + color.slice(1)} title={color[0].toUpperCase() + color.slice(1)} onClick={onPick} />
);

function TypeButton({ is, of, ...rest }: { is: FieldType; of: string } & Omit<ComponentProps<'button'>, 'is'>) {
  const { icon: Icon, label } = TYPES[is];
  return (
    <button type="button" className="kd-ed-pick" {...rest} aria-label={`Type of ${of || 'this field'}: ${label}`}>
      <Icon strokeWidth={1.8} aria-hidden />
      {label}
      <ChevronDown strokeWidth={1.8} aria-hidden />
    </button>
  );
}

/** What can be chosen in a field: a name and a colour each. */
function Options({ field, fresh, onChange, onAdd }: { field: DraftField; fresh: number; onChange: (options: DraftOption[]) => void; onAdd: () => void }) {
  const { options } = field;
  const set = (key: number, patch: Partial<DraftOption>) => onChange(options.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  return (
    <div className="kd-ed-options">
      {options.map((o, i) => (
        <Sortable key={o.key} name={o.name || 'choice'} index={i} group={`options-${field.key}`} onMove={(from, to) => onChange(moved(options, from, to))}>
          <div className="kd-ed-option">
            <Menu entries={COLORS.map((c) => ({ label: c[0].toUpperCase() + c.slice(1), face: <i className={`kd-ed-dot c-${c}`} aria-hidden />, hint: c === o.color ? '✓' : undefined, run: () => set(o.key, { color: c }) }))}>
              <button type="button" className={`kd-ed-dot c-${o.color}`} aria-label={`Colour of ${o.name || 'this choice'}: ${o.color}`} title="Colour" />
            </Menu>
            <input
              className="kd-ed-input"
              value={o.name}
              onChange={(e) => set(o.key, { name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (o.name.trim()) onAdd();
              }}
              placeholder="Something to choose"
              aria-label="Name of the choice"
              maxLength={40}
              autoFocus={o.key === fresh}
            />
            <IconButton icon={X} label={`Remove ${o.name || 'this choice'}`} onClick={() => onChange(options.filter((x) => x.key !== o.key))} />
          </div>
        </Sortable>
      ))}
      <button type="button" className="kd-ed-add" onClick={onAdd}>
        <Plus strokeWidth={1.8} aria-hidden />
        Add a choice
      </button>
    </div>
  );
}

/** The line being dragged, and the list it belongs to. */
let held: { group: string; index: number; height: number } | null = null;

/** A line with a grip to drag it by, or to move it with the arrow keys. It makes room as it goes. */
function Sortable({ name, index, group, onMove, children }: { name: string; index: number; group: string; onMove: (from: number, to: number) => void; children: ReactNode }) {
  const [on, setOn] = useState(false);
  return (
    <div
      className="kd-ed-sortable"
      data-held={on || undefined}
      onDragOver={(e) => {
        if (held?.group !== group) return;
        e.preventDefault();
        e.stopPropagation();
        if (held.index === index) return;
        // Only when the pointer is still on it afterwards, so a low line and a high one don't keep changing places.
        const box = e.currentTarget.getBoundingClientRect();
        if (held.index < index ? e.clientY < box.bottom - held.height : e.clientY > box.top + held.height) return;
        onMove(held.index, index);
        held.index = index;
      }}
      onDrop={(e) => held && e.preventDefault()}
    >
      <span
        className="kd-ed-grip"
        role="button"
        tabIndex={0}
        draggable
        aria-label={`Move ${name}: arrow up or down`}
        title="Drag to move"
        onDragStart={(e) => {
          e.stopPropagation();
          held = { group, index, height: e.currentTarget.parentElement!.offsetHeight };
          e.dataTransfer.setData('application/x-cabinet-order', String(index));
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setDragImage(e.currentTarget.parentElement!, 8, 12);
          setOn(true);
        }}
        onDragEnd={() => {
          held = null;
          setOn(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          onMove(index, index + (e.key === 'ArrowUp' ? -1 : 1));
        }}
      />
      <div>{children}</div>
    </div>
  );
}

/** Other words to find an icon by. */
const ALSO: Record<string, string> = {
  box: 'project package thing', lightbulb: 'idea', 'graduation-cap': 'class course school study', 'book-open': 'reading book', 'user-round': 'person contact', 'users-round': 'people team meeting family', 'file-text': 'note page document',
  'calendar-check': 'day date event', rocket: 'launch startup', target: 'goal aim', flag: 'goal milestone country', star: 'favorite', heart: 'love health', sparkles: 'magic new', zap: 'energy electric power', brain: 'mind thinking memory',
  'message-circle': 'chat talk conversation', quote: 'saying', 'pen-line': 'writing essay draft', newspaper: 'article news', library: 'books shelf', link: 'web site', globe: 'world web country', languages: 'language translate word', 'flask-conical': 'experiment test science',
  atom: 'science physics', code: 'software program app', wrench: 'tool repair fix', hammer: 'tool build making', 'briefcase-business': 'work job client', 'building-2': 'company office city', landmark: 'museum bank history', scale: 'law decision weigh',
  banknote: 'money cash', wallet: 'money budget spending', 'shopping-bag': 'shop buy', shirt: 'clothes wardrobe', gift: 'present birthday', gem: 'jewel treasure', home: 'house room', map: 'trip travel', 'map-pin': 'place location', compass: 'explore direction',
  plane: 'trip travel flight', mountain: 'hike outdoors', backpack: 'trip hike travel', utensils: 'food restaurant dinner', 'chef-hat': 'recipe cooking food', coffee: 'cafe drink', dumbbell: 'workout gym sport', trophy: 'win award sport', stethoscope: 'doctor health medical',
  sprout: 'plant garden grow', leaf: 'plant nature', 'flower-2': 'plant garden', 'paw-print': 'pet animal dog cat', palette: 'art paint color design', brush: 'art paint', camera: 'photo picture', image: 'photo picture', film: 'movie video', clapperboard: 'movie film',
  music: 'song album record', headphones: 'podcast listen audio', mic: 'voice podcast record', 'gamepad-2': 'game play', folder: 'files', circle: 'dot plain',
};

function IconGrid({ value, color, onPick }: { value: string; color: Color; onPick: (icon: string) => void }) {
  const [typed, setTyped] = useState('');
  const q = typed.trim().toLowerCase();
  const grid = useRef<HTMLDivElement>(null);
  // The one it has is in view, also when it came from a ready-made kind.
  useEffect(() => {
    const on = grid.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (on && grid.current) grid.current.scrollTop = on.offsetTop - grid.current.offsetTop - 34;
  }, [value]);
  const found = Object.entries(KIND_ICONS).filter(([name]) => !q || q.split(/\s+/).every((w) => `${name.replace(/-/g, ' ')} ${ALSO[name] ?? ''}`.includes(w)));
  return (
    <div className="kd-ed-icons">
      <label>
        <Search strokeWidth={1.8} aria-hidden />
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (q && found[0]) onPick(found[0][0]);
          }}
          placeholder="Find an icon"
          aria-label="Find an icon"
        />
      </label>
      <div ref={grid} role="radiogroup" aria-label="Icon" className={`c-${color}`}>
        {found.map(([name, Icon]) => (
          <button key={name} type="button" role="radio" aria-checked={name === value} aria-label={name.replace(/-/g, ' ').replace(/ \d$/, '')} title={name.replace(/-/g, ' ').replace(/ \d$/, '')} onClick={() => onPick(name)}>
            <Icon strokeWidth={1.8} aria-hidden />
          </button>
        ))}
        {!found.length && <p>No icon for that. Try another word.</p>}
      </div>
    </div>
  );
}
