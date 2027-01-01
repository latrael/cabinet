// The blocks Home is made of. Each one reads what it shows itself, and stays away when that is nothing.
import { Component, memo, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { GripVertical, Image as ImageIcon, Plus, Sparkles, X } from 'lucide-react';
import type { Kind } from '@cabinet/core/kinds';
import type { HomeBlock, Ref } from '@cabinet/core/layout';
import { extractLinks } from '@cabinet/core/links';
import type { ItemSummary } from '@cabinet/core/types';
import { byRecent } from '../canvas/actions.ts';
import { CanvasTilePreview } from '../canvas/CanvasTilePreview.tsx';
import '../canvas/canvases-list.css';
import { Markdown } from '../components/ItemContent.tsx';
import { DayNote } from '../days/DayNote.tsx';
import { Month } from '../days/Month.tsx';
import { api, canvasesQuery, todayQuery, type ItemDetail } from '../lib/api.ts';
import { deckQuery, layoutQuery, learn, ofKindQuery, useKinds, useToday } from '../lib/base.ts';
import { useLeaving } from '../lib/leaving.ts';
import { dragRef, itemInfo, REF_MIME, RefLink, refOf, useGo, useRefs, type RefInfo } from '../lib/go.tsx';
import { clamp } from '../lib/panel.ts';
import { printOf } from '../lib/pictures.ts';
import { openPalette } from '../lib/store.ts';
import { useNoteActions } from '../notes/actions.ts';
import { TaskRow } from '../tasks/TaskRow.tsx';
import { RightClick } from '../ui/menus.tsx';
import { PicturePicker } from '../ui/PicturePicker.tsx';
import { useRefMenu } from '../ui/refmenu.tsx';
import { Face, IconButton, Picture, Tile } from '../ui/ui.tsx';
import { FoundList, useFinds } from './Found.tsx';
import { Frame, useArrange } from './Frame.tsx';
import { patch, type Op } from './ops.ts';
import { CanvasOptions, KindOptions, LimitOptions, ProgressOptions } from './Options.tsx';
import { cardLine, isUnderWay, opening, pickItems, progressOf } from './show.ts';
import { slide } from './slide.ts';

interface Props {
  block: HomeBlock;
}

/** One line of a list: a face and a name. */
function Row({ info }: { info: RefInfo }) {
  const menu = useRefMenu();
  return (
    <RightClick entries={menu(info)}>
      <RefLink to={info.ref} item={info.item} className="hm-row" title={info.title}>
        <Face info={info} />
        <span className="ui-name">{info.title}</span>
      </RefLink>
    </RightClick>
  );
}

// ------------------------------------------------------------ a picture

const PHOTO_HEIGHT = 180;

function Photo({ block }: Props) {
  const { on, change, draft } = useArrange();
  const box = useRef<HTMLDivElement>(null);
  const { id, src } = block;
  const y = block.y ?? printOf(src)?.y ?? 50;
  const height = block.height ?? PHOTO_HEIGHT;
  const show = (to: number): Op => patch(id, { y: Math.round(clamp(to, 0, 100) * 10) / 10 });
  /** How much of the picture is out of sight above and below. */
  const hidden = () => {
    const img = box.current?.querySelector('img');
    if (!img?.naturalWidth) return 0;
    return (img.naturalHeight * Math.max(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight)) - img.clientHeight;
  };
  return (
    <Frame
      block={block}
      name="Photo"
      empty={!src && 'No picture yet. Pick one with the button above.'}
      live
      height={height}
      tools={
        <PicturePicker value={src} onPick={(next) => change(patch(id, { src: next, y: undefined }))}>
          <IconButton icon={ImageIcon} label="Change the photo" />
        </PicturePicker>
      }
    >
      {src && (
        <div
          ref={box}
          className="hm-photo"
          style={{ height }}
          {...(on && {
            role: 'slider',
            tabIndex: 0,
            title: 'Drag to choose what shows',
            'aria-label': 'Which part of the photo shows',
            'aria-orientation': 'vertical' as const,
            'aria-valuenow': Math.round(y),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            onPointerDown: (e) => {
              const room = hidden();
              if (room < 2) return;
              let op: Op | undefined;
              slide(e, {
                move: ({ dy }) => draft((op = show(y - (dy / room) * 100))),
                end: (kept) => {
                  if (kept && op) change(op);
                  draft();
                },
              });
            },
            onKeyDown: (e) => {
              const by = { ArrowUp: -4, ArrowDown: 4 }[e.key];
              if (!by) return;
              e.preventDefault();
              change(show(y + by));
            },
          })}
        >
          <Picture src={src} w={1280} y={y} />
        </div>
      )}
    </Frame>
  );
}

// ------------------------------------------------------------ today

const longDay = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

function Today({ block }: Props) {
  const now = useToday();
  return (
    <Frame block={block} name="Today’s note">
      <h2 className="hm-date">
        <RefLink to="today">{longDay.format(new Date(`${now}T12:00:00Z`))}</RefLink>
      </h2>
      <DayNote day={now} />
    </Frame>
  );
}

function Calendar({ block }: Props) {
  const now = useToday();
  return (
    <Frame block={block} name="Calendar">
      <Month day={now} />
    </Frame>
  );
}

// ------------------------------------------------------------ lists

/** Pages picked by hand. While arranging they can be added, taken out and put in order, or dropped here from the sidebar. */
function Pages({ block }: Props) {
  const { on, change } = useArrange();
  const refs = useMemo(() => block.items ?? [], [block.items]);
  const info = useRefs(refs);
  const [at, setAt] = useState<Ref | 'end' | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const title = block.title ?? 'Pages';

  const place = (ref: Ref, before: Ref | 'end') =>
    ref !== before &&
    change(
      patch(block.id, ({ items = [] }) => {
        const rest = items.filter((r) => r !== ref);
        rest.splice(rest.includes(before) ? rest.indexOf(before) : rest.length, 0, ref);
        return { items: rest };
      }),
    );
  const takeOut = (ref: Ref) => change(patch(block.id, ({ items = [] }) => ({ items: items.filter((r) => r !== ref) })));
  const over = (e: DragEvent, ref: Ref | 'end') => {
    if (!e.dataTransfer.types.includes(REF_MIME)) return;
    e.preventDefault();
    e.stopPropagation();
    if (ref === 'end') return setAt('end');
    const box = e.currentTarget.getBoundingClientRect();
    setAt(e.clientY < box.top + box.height / 2 ? ref : (refs[refs.indexOf(ref) + 1] ?? 'end'));
  };
  const step = (e: KeyboardEvent, ref: Ref) => {
    const i = refs.indexOf(ref);
    const before = e.key === 'ArrowUp' ? refs[i - 1] : e.key === 'ArrowDown' && i < refs.length - 1 ? (refs[i + 2] ?? 'end') : undefined;
    if (!before) return;
    e.preventDefault();
    place(ref, before);
    // The row moved in the page, which takes the focus away.
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-ref="${CSS.escape(ref)}"] .hm-row-grip`)?.focus());
  };

  if (!on) {
    const rows = refs.map(info).filter((i) => !i.missing && i.title);
    return (
      <Frame block={block} name={title} title={title} empty={!rows.length}>
        {rows.map((i) => (
          <Row key={i.ref} info={i} />
        ))}
      </Frame>
    );
  }
  return (
    <Frame block={block} name={title} title={title} live>
      <div
        onDragOver={(e) => over(e, 'end')}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setAt(null)}
        onDrop={(e) => {
          const ref = e.dataTransfer.getData(REF_MIME);
          setAt(null);
          if (!ref) return;
          e.preventDefault();
          e.stopPropagation();
          place(ref, at ?? 'end');
        }}
      >
        <ul ref={list} data-over={at === 'end' || undefined} className="hm-pages">
          {refs.map((ref) => {
            const i = info(ref);
            return (
              <li key={ref} className="hm-row" data-ref={ref} data-before={at === ref || undefined} draggable onDragStart={(e) => dragRef(e, ref, i.item)} onDragOver={(e) => over(e, ref)}>
                <button type="button" className="hm-row-grip" aria-label={`Move ${i.title}`} title="Drag to move, or use the arrow keys" onKeyDown={(e) => step(e, ref)}>
                  <GripVertical aria-hidden />
                </button>
                <Face info={i} />
                <span className={`ui-name ${i.missing ? 'ui-muted' : ''}`}>{i.title}</span>
                <IconButton icon={X} label={`Take ${i.title} out`} title="Take out" onClick={() => takeOut(ref)} />
              </li>
            );
          })}
        </ul>
        <button type="button" className="hm-row hm-add" onClick={() => openPalette({ pick: { title: `Add to ${title}`, onPick: (item) => place(refOf(item), 'end') } })}>
          <Plus strokeWidth={1.8} aria-hidden />
          Add a page
        </button>
      </div>
    </Frame>
  );
}

function KindCard({ item, kind }: { item: ItemSummary; kind: Kind }) {
  const info = itemInfo(item, [kind]);
  const menu = useRefMenu();
  return (
    <RightClick entries={menu(info)}>
      <RefLink to={info.ref} item={item} className="hm-card">
        {info.cover ? (
          <Picture src={info.cover} w={480} />
        ) : (
          <span className={`hm-plain c-${kind.color}`}>
            <Tile icon={kind.icon} color={kind.color} size="lg" />
          </span>
        )}
        <b>{info.title}</b>
        <small>{cardLine(item, kind)}</small>
      </RefLink>
    </RightClick>
  );
}

function OfKind({ block }: Props) {
  const kind = useKinds().find((k) => k.id === block.kind);
  const view = block.view === 'cards' ? 'cards' : 'list';
  const limit = block.limit ?? (view === 'cards' ? 3 : 5);
  const all = useQuery({ ...ofKindQuery(block.kind ?? ''), enabled: !!kind }).data;
  const name = block.title ?? kind?.plural ?? 'A kind';
  const options = <KindOptions block={block} name={name} view={view} limit={limit} />;
  if (!kind) return <Frame block={block} name={name} title={name} empty="This kind isn’t there any more. Pick another one above." tools={options} />;
  const items = pickItems(all ?? [], kind, block.where, limit);
  const stage = Object.values(block.where ?? {}).join(', ');
  return (
    <Frame
      block={block}
      name={name}
      title={name}
      to={`kind:${kind.id}`}
      aside={
        <RefLink to={`kind:${kind.id}`} className="hm-all">
          All {kind.plural.toLowerCase()}
        </RefLink>
      }
      empty={!items.length && (all ? (stage ? `Nothing is at “${stage}” right now.` : `There are no ${kind.plural.toLowerCase()} yet.`) : true)}
      tools={options}
    >
      {view === 'cards' ? (
        <div className="hm-cards">
          {items.map((i) => (
            <KindCard key={i.id} item={i} kind={kind} />
          ))}
        </div>
      ) : (
        items.map((i) => <Row key={i.id} info={itemInfo(i, [kind])} />)
      )}
    </Frame>
  );
}

function Tasks({ block }: Props) {
  const limit = block.limit ?? 6;
  const now = useToday();
  const noteToo = useQuery({ ...layoutQuery, select: (v) => v.layout.home.some((c) => c.blocks.some((b) => b.type === 'today')) }).data;
  // What is in today's note is on the page already.
  const tasks = useQuery(deckQuery(limit + 6)).data?.filter((t) => !noteToo || t.item.slug !== now).slice(0, limit);
  const title = block.title ?? 'On deck';
  return (
    <Frame
      block={block}
      name={title}
      title={title}
      to="tasks"
      aside={
        <RefLink to="tasks" className="hm-all">
          All tasks
        </RefLink>
      }
      empty={!tasks?.length && (tasks ? 'Nothing to do right now. Checkboxes in your notes show up here.' : true)}
      tools={<LimitOptions block={block} name={title} limit={limit} />}
    >
      {tasks?.map((t) => (
        <TaskRow key={`${t.itemId}:${t.line}`} task={t} />
      ))}
    </Frame>
  );
}

function JustIn({ block }: Props) {
  const kinds = useKinds();
  const limit = block.limit ?? 4;
  const inbox = useQuery({ ...todayQuery, staleTime: 10_000 }).data;
  const title = block.title ?? 'Just in';
  return (
    <Frame
      block={block}
      name={title}
      title={title}
      to="inbox"
      aside={
        <RefLink to="inbox" className="hm-all" data-stays>
          {inbox?.inboxCount} waiting
        </RefLink>
      }
      empty={!inbox?.items.length && (inbox ? 'Nothing is waiting. What you save shows up here first.' : true)}
      tools={<LimitOptions block={block} name={title} limit={limit} />}
    >
      {inbox?.items.slice(0, limit).map(({ item }) => (
        <Row key={item.id} info={itemInfo(item, kinds)} />
      ))}
    </Frame>
  );
}

// ------------------------------------------------------------ what Cabinet noticed

function Found({ block }: Props) {
  const title = block.title ?? 'Found overnight';
  return (
    <Frame block={block} name={title} title={title} icon={Sparkles} className="c-purple" empty={!useFinds().length && 'Nothing waiting. New ones arrive overnight.'}>
      <FoundList />
    </Frame>
  );
}

const month = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

function Past({ block }: Props) {
  const kinds = useKinds();
  const today = useQuery({ ...todayQuery, staleTime: 10_000 }).data;
  const past = today?.past[0];
  const title = block.title ?? 'From a while ago';
  const info = past && itemInfo(past.item, kinds);
  const about = past && (past.summary ?? past.item.excerpt ?? past.item.why);
  return (
    <Frame block={block} name={title} title={title} empty={!past && (today ? 'Nothing from before goes with what you saved lately.' : true)}>
      {info && (
        <RefLink to={info.ref} item={info.item} className="hm-past">
          <b>{info.title}</b>
          {about && <span>{opening(about)}</span>}
          <small>
            Saved in {month.format(new Date(past.item.created))}, {past.reason}
          </small>
        </RefLink>
      )}
    </Frame>
  );
}

/** More steps than this are a bar: the ticks would be too thin to count. */
const MOST_TICKS = 40;

function Ticks({ done, total }: { done: number; total: number }) {
  const say = `${done} of ${total}`;
  if (total > MOST_TICKS) return <div className="hm-ticks" data-bar role="img" aria-label={say} style={{ '--done': `${(done / total) * 100}%` } as CSSProperties} />;
  return (
    <div className="hm-ticks" role="img" aria-label={say}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} data-done={i < done || undefined} />
      ))}
    </div>
  );
}

function Progress({ block }: Props) {
  const kinds = useKinds();
  const counted = kinds.filter((k) => k.fields.some((f) => f.type === 'progress'));
  const named = useRefs(useMemo(() => (block.item ? [block.item] : []), [block.item]));
  const lists = useQueries({ queries: counted.map((k) => ({ ...ofKindQuery(k.id), enabled: !block.item })) });
  const one = block.item ? named(block.item) : undefined;
  const items = one ? (one.item ? [one.item] : []) : counted.flatMap((k, i) => (lists[i].data ?? []).filter((x) => isUnderWay(x, k))).slice(0, block.limit ?? 3);
  const rows = items.flatMap((item) => {
    const info = itemInfo(item, kinds);
    const p = progressOf(item, info.kind);
    return p ? [{ info, done: p[0], total: p[1] }] : [];
  });
  const known = one ? !!one.item || one.missing : lists.every((l) => !l.isPending);
  const none = one?.item ? `${one.title} doesn’t say how far along it is. Give it a progress field, like 4/12.` : one?.missing ? 'That page isn’t here any more. Pick another one above.' : 'Nothing with a progress field is under way.';
  return (
    <Frame block={block} name="Progress" empty={!rows.length && (known ? none : true)} tools={<ProgressOptions block={block} name="Progress" />}>
      {rows.map(({ info, done, total }) => (
        <div key={info.ref} className={`hm-progress c-${info.color}`}>
          <header className="hm-head">
            <h2>
              <RefLink to={info.ref} item={info.item}>
                {info.title}
              </RefLink>
            </h2>
            <small>
              {done} of {total}
            </small>
          </header>
          <Ticks done={done} total={total} />
        </div>
      ))}
    </Frame>
  );
}

// ------------------------------------------------------------ a canvas, and words

function Canvas({ block }: Props) {
  const canvases = useQuery(canvasesQuery).data;
  const canvas = canvases && (block.canvas ? canvases.find((c) => c.slug === block.canvas) : byRecent(canvases)[0]);
  const height = block.height ?? 200;
  const title = block.title ?? canvas?.name ?? 'Canvas';
  return (
    <Frame
      block={block}
      name={title}
      title={title}
      to={canvas && `canvas:${canvas.slug}`}
      height={height}
      empty={!canvas && (canvases ? 'This canvas isn’t there any more. Pick another one above.' : true)}
      tools={<CanvasOptions block={block} name={title} shown={canvas?.slug} />}
    >
      {canvas && (
        <RefLink to={`canvas:${canvas.slug}`} className="hm-canvas" style={{ height }} aria-label={`Open ${canvas.name}`}>
          <CanvasTilePreview preview={canvas.preview} />
        </RefLink>
      )}
    </Frame>
  );
}

/** What the `[[links]]` in a text point at, in the shape the Markdown view takes. */
function useLinks(text: string): ItemDetail | undefined {
  const targets = [...new Set(extractLinks(text).map((l) => l.target))].sort();
  const refs = useQuery({
    queryKey: ['home-links', targets.join('\n')],
    queryFn: async () => {
      const r = await api<{ refs: Record<string, { kind: string; item?: ItemSummary } | null> }>('/api/notes/resolve', { method: 'POST', json: { refs: targets } });
      learn(Object.values(r.refs).map((x) => x?.item));
      return r.refs;
    },
    enabled: targets.length > 0,
    placeholderData: (p) => p,
  }).data;
  return useMemo(() => refs && ({ outgoing: Object.entries(refs).flatMap(([target, r]) => (r?.item ? [{ target, item: r.item }] : [])) } as unknown as ItemDetail), [refs]);
}

function TextField({ block }: Props) {
  const { change } = useArrange();
  /** What was typed and isn't saved yet. Otherwise the block's own text shows, which an agent may change meanwhile. */
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? block.text ?? '';
  const el = useRef<HTMLTextAreaElement>(null);
  const keep = () => {
    if (typed === null) return;
    change(patch(block.id, { text: typed }));
    setTyped(null);
  };
  useLeaving(keep);
  useEffect(() => {
    const t = setTimeout(keep, 600);
    return () => clearTimeout(t);
  });
  // As tall as what is in it.
  useEffect(() => {
    el.current!.style.height = 'auto';
    el.current!.style.height = `${el.current!.scrollHeight}px`;
  }, [text]);
  return (
    <textarea
      ref={el}
      className="hm-text"
      value={text}
      rows={2}
      placeholder="Write something. Markdown works, and so do [[links]]."
      aria-label="Text"
      onChange={(e) => setTyped(e.target.value)}
      onBlur={keep}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}

function Text({ block }: Props) {
  const { on } = useArrange();
  const go = useGo();
  const actions = useNoteActions();
  const text = block.text ?? '';
  const links = useLinks(text);
  return (
    <Frame block={block} name="Text" live empty={!on && !text.trim()}>
      {on ? (
        <TextField block={block} />
      ) : (
        <Markdown
          md={text}
          note
          detail={links}
          onOpenLink={(to, { newTab, heading }) => {
            const item = links?.outgoing.find((l) => l.item?.id === to)?.item;
            if (to.endsWith('/')) go(`folder:${to.slice(0, -1)}`, newTab ? 'tab' : undefined);
            else if (item) go(refOf(item), newTab ? 'tab' : undefined, { item, heading });
            // One that isn't there yet is made, as in a note.
            else void actions.follow(to, { newTab, heading });
          }}
        />
      )}
    </Frame>
  );
}

/** A type from a newer Cabinet, or a typo in the file. It is kept. */
const Unknown = ({ block }: Props) => <Frame block={block} name={block.title ?? block.type} empty="Cabinet can’t show this kind of block. It stays here until you remove it." />;

const Broken = ({ block }: Props) => <Frame block={block} name={block.type} empty="This block has something in it that Cabinet can’t show. Take it away and add it again." />;

const BLOCKS: Record<string, (p: Props) => ReactElement | null> = {
  photo: Photo,
  today: Today,
  pages: Pages,
  kind: OfKind,
  tasks: Tasks,
  found: Found,
  progress: Progress,
  inbox: JustIn,
  calendar: Calendar,
  canvas: Canvas,
  text: Text,
  past: Past,
};

/** A block that can't be drawn says so, and the rest of Home is still there. */
class Safe extends Component<Props & { children: ReactNode }, { failed: boolean; block: HomeBlock }> {
  override state = { failed: false, block: this.props.block };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps({ block }: Props, state: { block: HomeBlock }) {
    // Another try once it says something else.
    return block === state.block ? null : { failed: false, block };
  }
  override render() {
    return this.state.failed ? <Broken block={this.props.block} /> : this.props.children;
  }
}

export const Block = memo(function Block({ block }: Props) {
  const Shown = Object.hasOwn(BLOCKS, block.type) ? BLOCKS[block.type] : Unknown;
  return (
    <Safe block={block}>
      <Shown block={block} />
    </Safe>
  );
});
