// Ask (#44, Knovum's right panel): the Ask pipeline (`/api/chat`), narrowed to the items on this
// canvas or open to the whole library. Citations select their card; an answer can be added to
// the canvas as a text card with arrows to the cards it cites, as one undo step.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, BookOpen, Loader2, Plus, Search, Sparkles, Square, SquarePlus, X } from 'lucide-react';
import { isKnownCanvasNode, type CanvasEdge, type CanvasFileRef, type CanvasNode, type CanvasTextNode } from '@cabinet/core/canvas';
import { linkKey } from '@cabinet/core/links';
import { api } from '../../lib/api.ts';
import { applyChatEvent, citedItems, streamChat, toolLabel, type AiStatus, type ChatItemRef, type ChatMsg, type ChatScope } from '../../lib/chat.ts';
import { renderMarkdown } from '../../lib/markdown.ts';
import { TYPE_ICON } from '../../lib/meta.ts';
import { connectSides, makeEdge } from '../connect.ts';
import { addNodes, newId, nodeBox } from '../doc-ops.ts';
import { snap, unionBoxes, type Point } from '../geometry.ts';
import { freeSpot } from '../library-place.ts';
import type { CanvasStore } from '../store.ts';
import { useCanvas } from '../useCanvas.ts';
import type { PanelSize } from '../../lib/panel.ts';
import { SidePanel } from './SidePanel.tsx';

export const ASK_SIZE: PanelSize = { key: 'cabinet.canvas.askWidth', initial: 400, min: 320, max: 720 };

type Scope = 'canvas' | 'library';
const SCOPE_KEY = 'cabinet.canvas.askScope';
function rememberedScope(): Scope {
  try {
    return sessionStorage.getItem(SCOPE_KEY) === 'library' ? 'library' : 'canvas';
  } catch {
    return 'canvas';
  }
}

/** The label of the undo step that adds an answer to the canvas. */
export const ADD_ANSWER_LABEL = 'Add answer to canvas';
const ANSWER_WIDTH = 360;

interface Props {
  open: boolean;
  name: string;
  store: CanvasStore;
  items: Record<string, CanvasFileRef>;
  width: number;
  setWidth: (w: number) => void;
  othersWidth: number;
  revealCard: (id: string) => void;
  /** Give the keyboard to a card (so ⌘Z, Delete and the arrow keys act on it). */
  focusCard: (id: string) => void;
  viewCentre: () => Point;
  /** Read an item that is not on the canvas. */
  readItem: (itemId: string) => void;
  announce: (text: string) => void;
  onClose: () => void;
}

/** Library item id → the cards showing it, in document order. */
function cardsByItem(nodes: readonly CanvasNode[], items: Record<string, CanvasFileRef>) {
  const map = new Map<string, CanvasNode[]>();
  for (const n of nodes) {
    if (!isKnownCanvasNode(n) || n.type !== 'file') continue;
    const ref = items[n.file];
    if (!ref || ref.missing) continue;
    map.set(ref.id, [...(map.get(ref.id) ?? []), n]);
  }
  return map;
}

/** What the canvas narrows Ask to: its library items and the text written on it. */
function canvasScope(nodes: readonly CanvasNode[], items: Record<string, CanvasFileRef>, label: string): ChatScope {
  const ids = [...cardsByItem(nodes, items).keys()];
  const notes = nodes.flatMap((n) => (isKnownCanvasNode(n) && n.type === 'text' && typeof n.text === 'string' && n.text.trim() ? [n.text.trim()] : []));
  return { ids, notes, label };
}

/** A rough height for a text card holding `text` at ANSWER_WIDTH, before it is drawn. */
function answerHeight(text: string): number {
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 44)), 0);
  return Math.min(720, Math.max(120, snap(36 + lines * 21)));
}

export function AskPanel({ open, name, store, items, width, setWidth, othersWidth, revealCard, focusCard, viewCentre, readItem, announce, onClose }: Props) {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: () => api<AiStatus>('/api/ai/status'), enabled: open });
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatId, setChatId] = useState<string | undefined>();
  const [scope, setScope] = useState<Scope>(rememberedScope);
  /** Answers already added to the canvas (by index), so the button says so. */
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(SCOPE_KEY, scope);
    } catch {
      /* private mode: back to this canvas next time */
    }
  }, [scope]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (open) requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
  }, [open]);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  const ready = !!status.data?.chat;
  const doc = useCanvas(store, (st) => st.doc);
  const onCanvas = useMemo(() => cardsByItem(doc.nodes, items), [doc.nodes, items]);
  const canvasEmpty = onCanvas.size === 0 && !doc.nodes.some((n) => isKnownCanvasNode(n) && n.type === 'text' && n.text.trim());

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy || !ready) return;
    const history: ChatMsg[] = [...msgs, { role: 'user', content: question }];
    setMsgs([...history, { role: 'assistant', content: '', tools: [] }]);
    setInput('');
    setBusy(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const update = (fn: (m: ChatMsg) => ChatMsg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);
    try {
      await streamChat(
        {
          chatId,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
          scope: scope === 'canvas' ? canvasScope(store.doc.nodes, items, name) : undefined,
        },
        (ev) => (ev.t === 'done' ? setChatId(ev.chatId) : update((m) => applyChatEvent(m, ev))),
        ctrl.signal,
      );
    } catch (e) {
      if (!ctrl.signal.aborted) update((m) => ({ ...m, error: (e as Error).message }));
    } finally {
      if (abort.current === ctrl) abort.current = null;
      setBusy(false);
    }
  }

  function stop() {
    abort.current?.abort();
    setBusy(false);
  }

  function restart() {
    stop();
    setMsgs([]);
    setChatId(undefined);
    setAdded(new Set());
    field.current?.focus();
  }

  /** A citation: select its card and bring it into view, or read the item when it is not on the canvas. */
  function cite(ref: Pick<ChatItemRef, 'id' | 'title'>) {
    const cards = onCanvas.get(ref.id);
    if (cards?.length) {
      revealCard(cards[0].id);
      announce(`Selected ${ref.title} on the canvas`);
    } else readItem(ref.id);
  }

  function addToCanvas(i: number) {
    const answer = msgs[i];
    const question = msgs[i - 1]?.content ?? '';
    const cited = citedItems(answer).flatMap((ref) => onCanvas.get(ref.id)?.[0] ?? []);
    const text = `**${question.replace(/\s+/g, ' ').trim()}**\n\n${answer.content.trim()}`;
    const size = { width: ANSWER_WIDTH, height: answerHeight(text) };
    const nodes = store.doc.nodes;
    const near = unionBoxes(cited.map(nodeBox));
    // Beside the cards it cites (to their right), else in the middle of the view; never on top of a card.
    const centre: Point = near ? [near.x + near.width + 120 + size.width / 2, near.y + near.height / 2] : viewCentre();
    const spot = freeSpot(nodes.map(nodeBox), size, centre);
    const node: CanvasTextNode = { id: newId(), type: 'text', text, ...spot };
    const edges: CanvasEdge[] = cited.map((target) => {
      const [fromSide, toSide] = connectSides(spot, nodeBox(target));
      return { ...makeEdge(node.id, fromSide, target.id, toSide), label: 'Cites' };
    });
    store.commit(ADD_ANSWER_LABEL, (d) => addNodes(d, [node], edges), { select: [node.id] });
    revealCard(node.id);
    // The keyboard moves to the new card, so ⌘Z takes the answer and its arrows away again.
    requestAnimationFrame(() => focusCard(node.id));
    setAdded((s) => new Set(s).add(i));
    announce(cited.length ? `Added the answer to the canvas with ${cited.length === 1 ? 'an arrow' : `${cited.length} arrows`} to the cards it cites` : 'Added the answer to the canvas');
  }

  // Keys inside the panel never reach the canvas shortcuts; Esc closes it.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  const placeholder = !status.data ? 'Checking the model…' : !ready ? 'Ask needs a model; see Settings' : scope === 'canvas' ? 'Ask about this canvas' : 'Ask about anything you’ve saved';
  return (
    <SidePanel side="right" open={open} label="Ask" size={ASK_SIZE} width={width} setWidth={setWidth} othersWidth={othersWidth} onKeyDown={onKeyDown} testId="canvas-ask">
      <header className="cv-panel-head">
        <Sparkles className="cv-panel-icon" size={16} strokeWidth={1.8} aria-hidden />
        <h2 className="cv-panel-title">Ask</h2>
        <button type="button" className="cv-panel-btn" aria-label="New conversation" title="New conversation" onClick={restart} disabled={!msgs.length}>
          <Plus size={17} strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="cv-panel-btn" aria-label="Close Ask" title="Close (Esc)" onClick={onClose} data-testid="canvas-ask-close">
          <X size={18} strokeWidth={1.7} aria-hidden />
        </button>
      </header>
      <div className="cv-ask-scope" role="radiogroup" aria-label="Answer from">
        {(['canvas', 'library'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={scope === s} className="cv-ask-scope-btn" onClick={() => setScope(s)} data-testid={`canvas-ask-scope-${s}`}>
            {s === 'canvas' ? 'This canvas' : 'Whole library'}
          </button>
        ))}
      </div>

      <div ref={log} className="cv-panel-body cv-ask-log" data-testid="canvas-ask-log" aria-live="polite" aria-busy={busy}>
        {status.data && !ready && (
          <div className="cv-ask-callout" role="status" data-testid="canvas-ask-unavailable">
            <p className="font-semibold text-ink">Ask needs a chat model.</p>
            <p>{status.data.reason ?? 'No chat model is set up.'}</p>
            <Link to="/settings" className="cv-ask-link">
              Open Settings
            </Link>
          </div>
        )}
        {ready && msgs.length === 0 && (
          <div className="cv-ask-empty">
            <p className="cv-ask-empty-title">{scope === 'canvas' ? `Ask about “${name}”` : 'Ask your cabinet'}</p>
            <p>
              {scope === 'canvas'
                ? canvasEmpty
                  ? 'Nothing is on this canvas yet. Add some cards, or ask the whole library.'
                  : `Answers come from the ${onCanvas.size === 1 ? 'one item' : `${onCanvas.size} items`} on this canvas and its text, with links to the cards they’re based on.`
                : `Answers come from your whole library. Running on ${status.data?.chatModel ?? 'your model'}.`}
            </p>
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="cv-ask-question">
              {m.content}
            </div>
          ) : (
            <Answer
              key={i}
              msg={m}
              streaming={busy && i === msgs.length - 1}
              onCanvas={onCanvas}
              added={added.has(i)}
              onCite={cite}
              onAdd={() => addToCanvas(i)}
            />
          ),
        )}
      </div>

      <form
        className="cv-ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={field}
          className="cv-ask-input"
          rows={2}
          placeholder={placeholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          disabled={!ready}
          aria-label="Question"
          data-testid="canvas-ask-input"
        />
        {busy ? (
          <button type="button" className="cv-ask-send" aria-label="Stop" title="Stop" onClick={stop}>
            <Square size={13} fill="currentColor" aria-hidden />
          </button>
        ) : (
          <button className="cv-ask-send" disabled={!input.trim() || !ready || (scope === 'canvas' && canvasEmpty)} aria-label="Send" data-testid="canvas-ask-send">
            <ArrowUp size={16} aria-hidden />
          </button>
        )}
      </form>
    </SidePanel>
  );
}

function Answer({
  msg,
  streaming,
  onCanvas,
  added,
  onCite,
  onAdd,
}: {
  msg: ChatMsg;
  streaming: boolean;
  onCanvas: ReadonlyMap<string, CanvasNode[]>;
  added: boolean;
  onCite: (ref: Pick<ChatItemRef, 'id' | 'title'>) => void;
  onAdd: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const html = useMemo(() => {
    const map = new Map(Object.entries(msg.items ?? {}).map(([k, v]) => [linkKey(k), v]));
    return renderMarkdown(msg.content, (t) => {
      const i = map.get(linkKey(t));
      return i ? { id: i.id, title: i.title } : null;
    });
  }, [msg.content, msg.items]);
  // Inline citations of cards on this canvas look like the sources below.
  useLayoutEffect(() => {
    for (const a of body.current?.querySelectorAll<HTMLAnchorElement>('a.wikilink[data-id]') ?? []) a.toggleAttribute('data-on-canvas', onCanvas.has(a.dataset.id!));
  }, [html, onCanvas]);
  const sources = streaming ? [] : citedItems(msg);
  const onClick = (e: ReactMouseEvent) => {
    const a = (e.target as HTMLElement).closest('a.wikilink') as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    if (a.dataset.id) onCite({ id: a.dataset.id, title: a.textContent ?? '' });
  };
  return (
    <div className="cv-ask-answer" data-testid="canvas-ask-answer">
      {(msg.tools?.length ?? 0) > 0 && (
        <ul className="cv-ask-tools">
          {msg.tools!.map((t, j) => (
            <li key={j}>
              {t.name === 'search' ? <Search size={11} aria-hidden /> : <BookOpen size={11} aria-hidden />}
              {toolLabel(t)}
            </li>
          ))}
        </ul>
      )}
      {msg.content ? (
        <div ref={body} className="prose-cabinet cv-ask-text" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        !msg.error && <Loader2 size={16} className="animate-spin text-faded" aria-label="Thinking" />
      )}
      {msg.error && (
        <p className="cv-ask-error" role="alert">
          {msg.error}
        </p>
      )}
      {sources.length > 0 && (
        <div className="cv-ask-sources">
          <p className="cv-ask-sources-head">Sources · {sources.length}</p>
          <ul>
            {sources.map((s) => {
              const Icon = TYPE_ICON[s.type as keyof typeof TYPE_ICON] ?? BookOpen;
              const here = onCanvas.has(s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    className="cv-ask-source"
                    data-on-canvas={here || undefined}
                    title={here ? 'Select it on the canvas' : 'Not on this canvas. Read it.'}
                    onClick={() => onCite(s)}
                    data-testid="canvas-ask-citation"
                  >
                    <Icon size={14} strokeWidth={1.8} aria-hidden />
                    <span className="truncate">{s.title}</span>
                    {!here && <span className="cv-ask-source-note">not on canvas</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {msg.content && !streaming && !msg.error && (
        <button type="button" className="cv-ask-add" onClick={onAdd} data-testid="canvas-ask-add">
          <SquarePlus size={14} strokeWidth={1.8} aria-hidden /> {added ? 'Add to canvas again' : 'Add to canvas'}
        </button>
      )}
    </div>
  );
}
