import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, BookOpen, Loader2, NotebookPen, Plus, Search } from 'lucide-react';
import { linkKey } from '@cabinet/core/links';
import { api, type ItemDetail } from '../lib/api.ts';
import { renderMarkdown } from '../lib/markdown.ts';
import { relTime } from '../lib/meta.ts';
import { toast } from '../lib/store.ts';
import { applyChatEvent, streamChat, toolLabel, type AiStatus, type ChatMsg } from '../lib/chat.ts';
import { howOf, useGo } from '../lib/go.tsx';
import { Button } from '../ui/ui.tsx';
import './chat.css';

type Msg = ChatMsg;

const STARTERS = ['What did I save this week?', 'What should I come back to?', 'Which of my notes belong together?'];

function Answer({ msg }: { msg: Msg }) {
  const go = useGo();
  const html = useMemo(() => {
    const items = new Map(Object.entries(msg.items ?? {}).map(([k, v]) => [linkKey(k), v]));
    return renderMarkdown(msg.content, (t) => {
      const i = items.get(linkKey(t));
      return i ? { id: i.id, title: i.title } : null;
    });
  }, [msg]);
  return (
    <div
      className="prose-cabinet"
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a.wikilink') as HTMLAnchorElement | null;
        if (a?.dataset.id) {
          e.preventDefault();
          go(`item:${a.dataset.id}`, howOf(e));
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function ChatPage() {
  const s = useSearch({ strict: false }) as { id?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['ai-status'], queryFn: () => api<AiStatus>('/api/ai/status') });
  const chats = useQuery({ queryKey: ['chats'], queryFn: () => api<{ chats: Array<{ id: string; title: string; updated: string }> }>('/api/chats') });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatId, setChatId] = useState<string | undefined>(undefined);
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (s.id && s.id !== chatId) {
      api<{ messages: Msg[] }>(`/api/chats/${s.id}`).then((c) => {
        setMsgs(c.messages);
        setChatId(s.id);
      });
    }
    if (!s.id) {
      setMsgs([]);
      setChatId(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const history: Msg[] = [...msgs, { role: 'user', content: text.trim() }];
    setMsgs([...history, { role: 'assistant', content: '', tools: [] }]);
    setInput('');
    setBusy(true);
    const update = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);
    try {
      await streamChat({ chatId, messages: history.map((m) => ({ role: m.role, content: m.content })) }, (ev) => {
        if (ev.t === 'done') {
          setChatId(ev.chatId);
          if (!chatId) navigate({ to: '/chat', search: { id: ev.chatId } as any, replace: true });
          qc.invalidateQueries({ queryKey: ['chats'] });
        } else update((m) => applyChatEvent(m, ev));
      });
    } catch (e) {
      update((m) => ({ ...m, error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function saveAsNote(i: number) {
    const q = msgs[i - 1]?.content ?? 'Answer';
    const a = msgs[i];
    const title = q.length > 70 ? q.slice(0, 67).replace(/\s+\S*$/, '') + '…' : q;
    const d = await api<ItemDetail>('/api/items', { method: 'POST', json: { type: 'note', title, body: `${a.content}\n\n> Asked Cabinet: ${q}\n` } });
    toast('Saved as a note', { tone: 'ok', action: { label: 'Open', run: () => navigate({ to: '/item/$id', params: { id: d.item.id } }) } });
  }

  const ready = !!status.data?.chat;
  const past = chats.data?.chats ?? [];
  const started = !!s.id || msgs.length > 0;
  // The start page and a conversation each have the field in another place; the keyboard goes along.
  useEffect(() => {
    if (ready) field.current?.focus({ preventScroll: true });
  }, [ready, started]);
  const form = (
    <form
      className="ask-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send(input);
      }}
    >
      <textarea
        ref={field}
        rows={1}
        placeholder={!status.data ? 'Checking the model…' : !ready ? 'Ask needs a model; see Settings' : started ? 'Ask something else' : 'Ask about anything you’ve saved'}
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
        data-testid="chat-input"
      />
      <Button type="submit" tone="dark" disabled={busy || !input.trim() || !ready} aria-label="Send">
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ArrowUp aria-hidden />}
      </Button>
    </form>
  );

  if (!started) {
    return (
      <div className="ask">
        <h1 className="page-title">Ask</h1>
        <p className="page-lede">
          {!status.data ? (
            'Checking the model…'
          ) : ready ? (
            `Answers come from your library, with links to what they are based on. Running on ${status.data.chatModel}.`
          ) : (
            <>
              {(status.data.reason ?? 'No chat model is set up').replace(/\.?$/, '.')} <Link to="/settings">Open Settings</Link>
            </>
          )}
        </p>
        {form}
        <div className="ask-starters">
          {STARTERS.map((q) => (
            <button key={q} type="button" onClick={() => void send(q)} disabled={!ready}>
              {q}
            </button>
          ))}
        </div>
        {past.length > 0 && (
          <section className="ask-past" aria-labelledby="ask-past">
            <h2 id="ask-past">Earlier conversations</h2>
            <ul>
              {past.map((c) => (
                <li key={c.id}>
                  <Link to="/chat" search={{ id: c.id } as never}>
                    <span>{c.title}</span>
                    <time>{relTime(c.updated)}</time>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }
  return (
    <div className="ask" data-talk>
      <header className="ask-head">
        <h1>{past.find((c) => c.id === chatId)?.title ?? msgs[0]?.content ?? 'Ask'}</h1>
        <Link to="/chat" search={{} as never} className="ui-button">
          <Plus strokeWidth={1.8} aria-hidden /> New conversation
        </Link>
      </header>
      <div className="ask-log" data-testid="chat-log" aria-live="polite" aria-busy={busy}>
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="ask-question">
              {m.content}
            </div>
          ) : (
            <div key={i} className="ask-answer" data-testid="chat-answer">
              {(m.tools?.length ?? 0) > 0 && (
                <ul className="ask-tools">
                  {m.tools!.map((t, j) => (
                    <li key={j}>
                      {t.name === 'search' ? <Search aria-hidden /> : <BookOpen aria-hidden />}
                      {toolLabel(t)}
                    </li>
                  ))}
                </ul>
              )}
              {m.content ? <Answer msg={m} /> : !m.error && <Loader2 className="animate-spin text-faded" size={16} aria-label="Thinking" />}
              {m.error && (
                <p className="text-alert" role="alert">
                  {m.error}
                </p>
              )}
              {m.content && !(busy && i === msgs.length - 1) && (
                <Button icon={NotebookPen} onClick={() => void saveAsNote(i)}>
                  Save as note
                </Button>
              )}
            </div>
          ),
        )}
        <div ref={bottom} className="ask-end" />
      </div>
      {form}
    </div>
  );
}
