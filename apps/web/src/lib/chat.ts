// The Ask pipeline's client side: `/api/chat` streams NDJSON events. Shared by the Ask page and
// the canvas Ask panel (#44).

import { linkKey } from '@cabinet/core/links';

export interface ChatItemRef {
  id: string;
  title: string;
  type: string;
}

export interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  /** Items the answer used or cited, keyed by the slug or title it was cited with. */
  items?: Record<string, ChatItemRef>;
  tools?: Array<{ name: string; input: any }>;
  error?: string;
}

/**
 * Narrow what Ask answers from: only these library items (the cards on a canvas), plus the
 * canvas's own text. Omitted, Ask uses the whole library.
 */
export interface ChatScope {
  ids: string[];
  /** Where the question is asked from, e.g. the canvas name. */
  label?: string;
  /** Text written on the canvas itself (text cards), given to the model as context. */
  notes?: string[];
}

export type ChatEvent =
  | { t: 'text'; v: string }
  | { t: 'tool'; name: string; input: any }
  | { t: 'items'; items: Record<string, ChatItemRef> }
  | { t: 'error'; message: string }
  | { t: 'done'; chatId: string };

export interface ChatRequest {
  chatId?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  scope?: ChatScope;
}

/** POST a conversation to `/api/chat` and call `onEvent` for each streamed event. */
export async function streamChat(body: ChatRequest, onEvent: (ev: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).message ?? `Chat failed (${res.status})`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const flush = (line: string) => {
    if (line.trim()) onEvent(JSON.parse(line) as ChatEvent);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      flush(line);
    }
  }
  flush(buf + dec.decode());
}

/** Fold one streamed event into the answer being written. */
export function applyChatEvent(m: ChatMsg, ev: ChatEvent): ChatMsg {
  if (ev.t === 'text') return { ...m, content: m.content + ev.v };
  if (ev.t === 'tool') return { ...m, tools: [...(m.tools ?? []), { name: ev.name, input: ev.input }] };
  if (ev.t === 'items') return { ...m, items: ev.items };
  if (ev.t === 'error') return { ...m, error: ev.message };
  return m;
}

/** What a tool call did, in words. */
export function toolLabel(t: { name: string; input: any }) {
  if (t.name === 'search') return `Searched for “${t.input?.query ?? ''}”`;
  if (t.name === 'get_item') return `Read ${t.input?.ref ?? 'an item'}`;
  if (t.name === 'list_projects') return 'Looked at your projects';
  if (t.name === 'list_recent') return 'Looked at recent saves';
  return t.name;
}

/** The items an answer cites with `[[…]]`, in the order first cited. */
export function citedItems(m: ChatMsg): ChatItemRef[] {
  const items = m.items ?? {};
  const byKey = new Map(Object.entries(items).map(([k, v]) => [linkKey(k), v]));
  const out = new Map<string, ChatItemRef>();
  for (const match of m.content.matchAll(/\[\[([^\]|#\n]+)/g)) {
    const ref = byKey.get(linkKey(match[1]));
    if (ref && !out.has(ref.id)) out.set(ref.id, ref);
  }
  return [...out.values()];
}

/** Ask's status: whether a chat model is ready, and why not. */
export interface AiStatus {
  provider: string;
  chat: boolean;
  chatModel?: string;
  reason?: string;
}
