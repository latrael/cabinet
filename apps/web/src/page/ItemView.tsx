// The page of something saved: an article, a video, a PDF, a picture. Its source, why it was saved, what you wrote
// about it, and the thing itself.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSection, setSection } from '@cabinet/core/format';
import { EditorView } from '@codemirror/view';
import { AttachmentMedia, composeBody, contentHeading, ItemSourceLine, Markdown, splitBody, VideoPlayer, videoIds } from '../components/ItemContent.tsx';
import { Editor } from '../editor/Editor.tsx';
import { api, type Item } from '../lib/api.ts';
import { toast } from '../lib/store.ts';
import type { NoteActions } from '../notes/actions.ts';
import { useNoteText, type TextPart } from '../notes/useNoteText.ts';
import { Button } from '../ui/ui.tsx';
import type { It } from './model.ts';
import { Page, type PageTab } from './Page.tsx';

/** What you write is one part of the file; what was saved (the text, the timestamps) stays as it is. */
const NOTES: TextPart = {
  read: (item) => splitBody(item.body, item.type).notes,
  write: (item, text) => composeBody(text, splitBody(item.body, item.type).rest),
};

const failed = (e: Error) => toast(`Couldn’t save that: ${e.message}`, { tone: 'error', ms: 6000 });

export function ItemView({ it, beside, edit, actions }: { it: It; beside?: boolean; /** Start in your notes. */ edit?: boolean; actions: NoteActions }) {
  const detail = it.data!;
  const { item } = detail;
  const fm = item.frontmatter as Record<string, unknown>;
  const note = useNoteText(it, { part: NOTES });
  const [tab, setTab] = useState<PageTab>('page');
  const title = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<EditorView | null>(null);
  const content = item.type === 'video' ? null : getSection(item.body, 'Content');
  const summary = typeof fm.summary === 'string' ? fm.summary.trim() : '';
  return (
    <Page it={it} note={note} tab={tab} onTab={setTab} beside={beside} restore titleRef={title} onEnter={() => editor.current?.focus()} byline={<ItemSourceLine item={item} className="pg-byline" dates={false} />}>
      {summary && (
        <p className="pg-summary" data-testid="item-summary">
          {summary}
        </p>
      )}
      {fm.extraction === 'failed' && <PasteText item={item} />}
      <div className="pg-part pg-media">{item.type === 'video' ? <Video item={item} it={it} /> : <AttachmentMedia item={item} pdfHeight={beside ? '52vh' : undefined} />}</div>
      <section className="pg-part">
        <h2>Why I saved this</h2>
        <Why it={it} actions={actions} />
      </section>
      <section className="pg-part">
        <h2>Your notes</h2>
        <div className="pg-box" data-testid="notes-editor" data-dropzone>
          <Editor
            value={note.text}
            onChange={note.change}
            onSave={() => void note.save()}
            placeholder="What do you think about it? Type / for everything a note can hold, or [[ to link."
            excludeId={item.id}
            minHeight="72px"
            autoFocus={edit}
            ariaLabel="Notes"
            live
            title={item.title}
            onOpenLink={(target, opts) => void actions.follow(target, opts)}
            onView={(v) => (editor.current = v)}
          />
        </div>
      </section>
      {content && (
        <section className="pg-part pg-read" data-testid="reader">
          <h2>{contentHeading(item.type)}</h2>
          <Markdown md={content} detail={detail} onOpenLink={(target, opts) => void actions.follow(target, opts)} />
        </section>
      )}
    </Page>
  );
}

/** The reason it was saved. Kept when you leave it, whichever way. */
function Why({ it, actions }: { it: It; actions: NoteActions }) {
  const saved = it.data!.item.why ?? '';
  const [text, setText] = useState(saved);
  const [was, setWas] = useState(saved);
  // It changed somewhere else, and nothing else was typed here.
  if (was !== saved) {
    setWas(saved);
    if (text === was) setText(saved);
  }
  const latest = useRef(() => {});
  useEffect(() => {
    latest.current = () => {
      const why = text.trim();
      if (why !== saved.trim()) it.mutate(() => ({ frontmatter: { why: why || null } })).catch(failed);
    };
  });
  useEffect(() => () => latest.current(), []);
  return (
    <div onBlur={() => latest.current()}>
      <Editor value={text} onChange={setText} placeholder="Add your reason. Type [[ to link." excludeId={it.data!.item.id} ariaLabel="Why I saved this" live onOpenLink={(target, opts) => void actions.follow(target, opts)} />
    </div>
  );
}

/** The player, its timestamps, and a line to add one. */
function Video({ item, it }: { item: Item; it: It }) {
  const url = ((item.frontmatter as Record<string, unknown>).source as { url?: string } | undefined)?.url;
  const { yt, vm } = videoIds(url);
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const seconds = (s: string) => s.split(':').reduce((a, b) => a * 60 + Number(b), 0);
  const add = async () => {
    const at = seconds(time.trim());
    if (!/^\d+(:\d{1,2}){0,2}$/.test(time.trim())) return toast('Write the time like 4:12', { tone: 'error' });
    const label = [...(at >= 3600 ? [Math.floor(at / 3600)] : []), Math.floor((at % 3600) / 60), at % 60].map((n) => String(n).padStart(2, '0')).join(':');
    const link = yt ? `https://youtu.be/${yt}?t=${at}` : vm ? `https://vimeo.com/${vm}#t=${at}s` : url;
    try {
      await it.mutate((cur) => {
        const lines = (getSection(cur.body, 'Timestamps') ?? '').split('\n').filter((l) => l.trim());
        lines.push(`- [${label}](${link}) ${note.trim()}`.trimEnd());
        lines.sort((a, b) => seconds(/\[([\d:]+)\]/.exec(a)?.[1] ?? '0') - seconds(/\[([\d:]+)\]/.exec(b)?.[1] ?? '0'));
        return { body: setSection(cur.body, 'Timestamps', lines.join('\n')) };
      });
      setTime('');
      setNote('');
    } catch (e) {
      failed(e as Error);
    }
  };
  return (
    <VideoPlayer item={item}>
      <form
        className="pg-stamp"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="field" placeholder="04:12" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" />
        <input className="field" placeholder="What happens here" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Timestamp note" />
        <Button type="submit" disabled={!time.trim()}>
          Add
        </Button>
      </form>
    </VideoPlayer>
  );
}

/** Only the link was saved: read the page again, or paste its text. */
function PasteText({ item }: { item: Item }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const send = (what: string, json?: unknown) =>
    void api(`/api/items/${encodeURIComponent(item.id)}/${what}`, { method: 'POST', json }).then(
      () => qc.invalidateQueries(),
      (e: Error) => toast(e.message, { tone: 'error', ms: 6000 }),
    );
  return (
    <div className="pg-part pg-failed" data-testid="extraction-failed">
      <p>Cabinet couldn’t read this page, so only the link was saved. You can paste the text yourself, or try fetching it again.</p>
      {open && <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the article text here" aria-label="The article’s text" autoFocus />}
      <div>
        {open ? (
          <>
            <Button disabled={!text.trim()} onClick={() => send('content', { content: text })}>
              Save content
            </Button>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
          </>
        ) : (
          <>
            <Button onClick={() => setOpen(true)}>Paste content</Button>
            <Button onClick={() => send('refetch')}>Try again</Button>
          </>
        )}
      </div>
    </div>
  );
}
