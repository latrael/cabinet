import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, FileText, Image as ImageIcon, Link2, Loader2, X } from 'lucide-react';
import { DAY_KIND, groupField, kindForType, type Kind } from '@cabinet/core/kinds';
import { extractLinks } from '@cabinet/core/links';
import type { ItemType } from '@cabinet/core/types';
import { api, thumbUrl, type ItemDetail, type ItemSummary, type RelatedHit } from '../lib/api.ts';
import { setFrontmatter, useKinds } from '../lib/base.ts';
import { afterDialog } from '../lib/focus.ts';
import { itemInfo } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { host, MOD, TYPE_ICON, typeName } from '../lib/meta.ts';
import { notifyCapturePlaced, setUi, toast, useUi, type CaptureSeed } from '../lib/store.ts';
import { Editor } from '../editor/Editor.tsx';
import { Menu } from '../ui/menus.tsx';
import { Button, Face, IconButton, optionColor, Tile } from '../ui/ui.tsx';
import { TagInput } from './TagInput.tsx';
import './capture.css';

interface Preview {
  url?: string;
  kind?: string;
  title?: string;
  description?: string;
  image?: string;
  site?: string;
  author?: string;
  published?: string;
}

const URL_RE = /^(https?:\/\/|www\.)\S+\.\S+$/i;

export function isUrl(s: string) {
  return URL_RE.test(s.trim()) || /^https?:\/\/localhost(:\d+)?\//.test(s.trim()) || /^https?:\/\/127\.0\.0\.1(:\d+)?\//.test(s.trim());
}

export function CaptureSheet() {
  const seed = useUi((s) => s.capture);
  const open = !!seed;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && setUi({ capture: null })}>
      <Dialog.Portal>
        <Dialog.Overlay className="cap-overlay" />
        <Dialog.Content
          className="cap"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={afterDialog}
        >
          {seed && <CaptureForm key={JSON.stringify({ u: seed.url, t: seed.text, f: seed.files?.map((f) => f.name) })} seed={seed} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What a file will be saved as. */
const fileType = (f: File | undefined): ItemType => (f?.type.startsWith('image/') ? 'image' : f?.type.startsWith('audio/') ? 'audio' : 'pdf');

/** What it is to you, and for kinds with stages where it is at. */
function CaptureKind({ kind, stage, onKind, onStage }: { kind: Kind; stage?: string; onKind: (id: string) => void; onStage: (stage?: string) => void }) {
  const kinds = useKinds();
  const Icon = iconOf(kind.icon);
  const group = groupField(kind);
  // The keyboard goes back to where it was when a menu closes, so Tab goes on from there.
  const box = useRef<HTMLDivElement>(null);
  const back = (i: number) => (open: boolean) => void (open || requestAnimationFrame(() => box.current?.querySelectorAll('button')[i]?.focus()));
  return (
    <div ref={box} className="cap-kind">
      <Menu
        onOpen={back(0)}
        entries={[{ head: 'This is' }, ...kinds.filter((k) => k.id !== DAY_KIND).map((k) => ({ label: k.name, face: <Tile icon={k.icon} color={k.color} />, run: () => onKind(k.id) }))]}
      >
        <button type="button" className={`ui-kind c-${kind.color}`} aria-label={`Kind: ${kind.name}`} data-testid="capture-kind">
          <Icon strokeWidth={1.8} aria-hidden />
          {kind.name}
          <ChevronDown strokeWidth={1.8} aria-hidden />
        </button>
      </Menu>
      {group && (
        <Menu
          onOpen={back(1)}
          entries={[
            ...(group.options ?? []).map((o) => ({ label: o.name, face: <i className={`cap-dot c-${o.color ?? 'gray'}`} aria-hidden />, run: () => onStage(o.name) })),
            !!stage && 'line',
            !!stage && { label: `No ${group.label.toLowerCase()}`, run: () => onStage(undefined) },
          ]}
        >
          <button type="button" className={`ui-pill cap-stage c-${optionColor(group, stage ?? '')}`} data-empty={!stage || undefined} aria-label={`${group.label}: ${stage ?? 'not set'}`} data-testid="capture-stage">
            {stage ?? group.label}
            <ChevronDown strokeWidth={1.8} aria-hidden />
          </button>
        </Menu>
      )}
    </div>
  );
}

function CaptureForm({ seed }: { seed: CaptureSeed }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const startedAt = useRef(performance.now());

  const [url] = useState(seed.url ?? (seed.text && isUrl(seed.text) ? seed.text.trim() : ''));
  const [text, setText] = useState(seed.text && !isUrl(seed.text) ? seed.text : '');
  const [kind, setKind] = useState<'text' | 'quote' | 'note'>(seed.kind ?? (seed.text && seed.text.length < 400 && !seed.text.includes('\n\n') ? 'quote' : 'text'));
  const [author, setAuthor] = useState('');
  const files = useMemo(() => seed.files ?? [], [seed.files]);
  const mode: 'url' | 'text' | 'file' = files.length ? 'file' : url ? 'url' : 'text';

  const [why, setWhy] = useState('');
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [details, setDetails] = useState(false);
  const [links, setLinks] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | undefined>();
  const [stage, setStage] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useQuery({
    queryKey: ['preview', url],
    enabled: mode === 'url' && !!url,
    staleTime: 60_000,
    retry: false,
    queryFn: () => api<{ preview: Preview; existing: ItemSummary | null }>('/api/capture/preview', { method: 'POST', json: { url } }),
  });
  const p: Preview = preview.data?.preview ?? {};
  const existing = preview.data?.existing ?? null;

  const imgUrl = useMemo(() => (files[0] && files[0].type.startsWith('image/') ? URL.createObjectURL(files[0]) : null), [files]);
  useEffect(() => () => void (imgUrl && URL.revokeObjectURL(imgUrl)), [imgUrl]);

  // "Connects to…": related items for what we know so far.
  const relatedText = [title, p.title, p.description, text, why, files.map((f) => f.name.replace(/[-_.]/g, ' ')).join(' '), tags.join(' ')].filter(Boolean).join('\n');
  const [debounced, setDebounced] = useState(relatedText);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(relatedText), 350);
    return () => clearTimeout(t);
  }, [relatedText]);
  const related = useQuery({
    queryKey: ['related', debounced],
    enabled: details && debounced.trim().length > 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: () => api<{ hits: RelatedHit[] }>('/api/related', { method: 'POST', json: { text: debounced } }),
  });
  const whyLinks = new Set(extractLinks(why).map((l) => l.target.toLowerCase()));

  const kinds = useKinds();
  const typed = mode === 'text' && isUrl(text);
  const type: ItemType = mode === 'file' ? fileType(files[0]) : mode === 'url' || typed ? (p.kind === 'video' ? 'video' : 'link') : kind;
  const usual = kindForType(type, kinds);
  const whatKind = picked ?? usual;
  const itsKind = kinds.find((k) => k.id === whatKind) ?? kinds[0];

  const displayTitle = title || p.title || (mode === 'file' ? files[0]?.name : undefined) || (url ? host(url) : '') || '';

  async function save(openAfter: boolean) {
    if (saving) return;
    if (mode === 'text' && !text.trim()) {
      setError('Type or paste something to save.');
      return;
    }
    setSaving(true);
    setError(null);
    const extraPlaced: Array<[ItemDetail['item'], NonNullable<CaptureSeed['placement']>]> = [];
    try {
      let result: ItemDetail;
      const common = {
        why: why.trim() || undefined,
        tags,
        links,
        title: title.trim() || undefined,
      };
      if (mode === 'file') {
        const fd = new FormData();
        fd.append('file', files[0]);
        for (const [k, v] of Object.entries(common)) {
          if (v === undefined) continue;
          fd.append(k, Array.isArray(v) ? v.join(',') : String(v ?? ''));
        }
        result = await api<ItemDetail>('/api/capture', { method: 'POST', body: fd });
        for (const [i, extra] of files.slice(1).entries()) {
          const f2 = new FormData();
          f2.append('file', extra);
          const more = await api<ItemDetail>('/api/capture', { method: 'POST', body: f2 });
          // Dropped on a canvas: the other files are placed next to the first, fanned out.
          if (seed.placement && more?.item) extraPlaced.push([more.item, { ...seed.placement, x: seed.placement.x + 32 * (i + 1), y: seed.placement.y + 32 * (i + 1) }]);
        }
      } else if (mode === 'url' || typed) {
        result = await api<ItemDetail>('/api/capture', {
          method: 'POST',
          json: { url: url || text.trim(), preview: preview.data ? { ...p, kind: p.kind } : undefined, ...common },
        });
      } else {
        result = await api<ItemDetail>('/api/capture', { method: 'POST', json: { text, kind, author: author.trim() || undefined, ...common } });
      }
      // It is saved; what it is comes on top, and something you had already stays as it was.
      const more = { ...(picked && picked !== usual && { kind: picked }), ...(stage && { [groupField(itsKind)!.id]: stage }) };
      if (!result.duplicate && Object.keys(more).length) await setFrontmatter(result.item.id, more).catch((e: Error) => toast(`Saved, but not as ${itsKind.name.toLowerCase()}: ${e.message}`, { tone: 'error' }));
      const ms = Math.round(performance.now() - startedAt.current);
      (window as any).__lastCaptureMs = ms;
      setUi({ capture: null });
      if (seed.placement) notifyCapturePlaced(result.item, seed.placement);
      for (const [item, placement] of extraPlaced) notifyCapturePlaced(item, placement);
      qc.invalidateQueries();
      const where = result.item.status === 'inbox' ? 'to your inbox' : '';
      if (result.duplicate) toast('Already in your library', { action: { label: 'Open', run: () => navigate({ to: '/item/$id', params: { id: result.item.id } }) } });
      else
        toast(`Saved ${where}`.trim(), {
          tone: 'ok',
          action: openAfter ? undefined : { label: 'Open', run: () => navigate({ to: '/item/$id', params: { id: result.item.id } }) },
        });
      if (openAfter) navigate({ to: '/item/$id', params: { id: result.item.id } });
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void save(true);
    } else if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT' && !(e.target as HTMLElement).dataset.noSubmit) {
      e.preventDefault();
      void save(false);
    }
  };

  const Icon = mode === 'file' && type !== 'image' ? FileText : type === 'image' ? ImageIcon : type === 'video' ? TYPE_ICON.video : Link2;
  const found = related.data?.hits ?? [];
  const noted = [why && 'why', tags.length && `${tags.length} ${tags.length === 1 ? 'tag' : 'tags'}`, links.length && `${links.length} ${links.length === 1 ? 'link' : 'links'}`].filter(Boolean).join(', ');

  return (
    <form
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
      data-testid="capture-sheet"
    >
      <header className="cap-head">
        <Dialog.Title>Save to your cabinet</Dialog.Title>
        <Dialog.Close asChild>
          <IconButton icon={X} label="Close" />
        </Dialog.Close>
      </header>

      <div className="cap-body">
        {mode === 'text' ? (
          <div data-testid="capture-preview">
            <div className="cap-as" role="radiogroup" aria-label="Save as">
              {(['quote', 'text', 'note'] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} className="ui-vtab" onClick={() => setKind(k)}>
                  {typeName(k)}
                </button>
              ))}
              <label className="ui-vtab">
                Choose a file
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  data-no-submit=""
                  onChange={(e) => {
                    const chosen = [...(e.target.files ?? [])];
                    if (chosen.length) setUi({ capture: { ...seed, text: undefined, files: chosen } });
                  }}
                />
              </label>
            </div>
            <textarea className="field" value={text} autoFocus={!text} onChange={(e) => setText(e.target.value)} placeholder="Paste a link, or type a quote, a thought, a snippet" aria-label="Text" />
            {kind === 'quote' && <input className="field mt-2" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Who said it (optional)" aria-label="Who said it" />}
          </div>
        ) : (
          <div className="cap-what" data-testid="capture-preview">
            <div className="cap-picture">
              {imgUrl ? (
                <img src={imgUrl} alt="" />
              ) : p.image ? (
                <img src={thumbUrl(p.image, 240)} alt="" onError={(e) => (e.currentTarget.style.display = 'none')} />
              ) : (
                <Icon strokeWidth={1.5} aria-hidden />
              )}
            </div>
            <div>
              <input className="cap-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={displayTitle || 'Title'} aria-label="Title" autoFocus />
              <p className="cap-about">
                {mode === 'url'
                  ? (p.description ?? (preview.isFetching ? 'Looking at the page…' : url))
                  : `${files.length > 1 ? `${files.length} files, the first is ` : ''}${files[0]?.type || 'a file'}, ${Math.max(1, Math.round((files[0]?.size ?? 0) / 1024))} KB`}
              </p>
              {mode === 'url' && (
                <p className="cap-site">
                  {p.site ?? host(url)}
                  {preview.isFetching && <Loader2 size={12} className="animate-spin" aria-label="Fetching details" />}
                </p>
              )}
            </div>
          </div>
        )}
        {existing && <p className="cap-had">You saved this before as “{existing.title}”. Saving opens what you have.</p>}

        <div className="cap-more">
          <CaptureKind
            kind={itsKind}
            stage={stage}
            onKind={(id) => {
              setPicked(id);
              setStage(undefined);
            }}
            onStage={setStage}
          />
          <button type="button" className="ui-vtab" aria-expanded={details} onClick={() => setDetails((v) => !v)} data-testid="capture-details-toggle">
            Add details
            {!details && noted && <small>{noted}</small>}
            <ChevronRight aria-hidden />
          </button>
        </div>
        {details && (
          <div className="cap-details" data-testid="capture-details">
            <div>
              <span className="cap-label">Why I saved this</span>
              <div className="field">
                <Editor
                  value={why}
                  onChange={setWhy}
                  placeholder="Optional. Type [[ to link something you already have."
                  onSubmit={() => void save(true)}
                  onEnter={() => void save(false)}
                  ariaLabel="Why I saved this"
                  autoFocus
                />
              </div>
            </div>
            <div>
              <span className="cap-label">Tags</span>
              <TagInput value={tags} onChange={setTags} />
            </div>
            <div>
              <span className="cap-label">
                Goes with
                {found[0] && <small>{found[0].reason === 'similar meaning' ? 'by meaning' : 'by the words they share'}</small>}
              </span>
              {found.length === 0 ? (
                <p className="cap-none">{related.isFetching ? 'Looking through your cabinet…' : 'Nothing similar yet. It fills in as you add details.'}</p>
              ) : (
                <ul data-testid="connects-to">
                  {found.slice(0, 5).map((h) => {
                    const on = links.includes(h.item.id) || whyLinks.has(h.item.slug.toLowerCase());
                    return (
                      <li key={h.item.id}>
                        <button type="button" className="cap-link" onClick={() => setLinks((l) => (l.includes(h.item.id) ? l.filter((x) => x !== h.item.id) : [...l, h.item.id]))} aria-pressed={on}>
                          <i aria-hidden>{on && <Check strokeWidth={3} />}</i>
                          <Face info={itemInfo(h.item, kinds)} />
                          <span className="cap-name">{h.item.title}</span>
                          <small>{on ? 'Linked' : 'Link'}</small>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
        {error && (
          <p className="mt-3 text-alert" role="alert">
            {error}
          </p>
        )}
      </div>

      <footer className="cap-foot">
        <p>
          <kbd>Enter</kbd> saves, <kbd>{MOD} Enter</kbd> saves and opens
        </p>
        <Button disabled={saving} onClick={() => void save(true)}>
          Save and open
        </Button>
        <Button type="submit" tone="dark" disabled={saving} data-testid="capture-save" autoFocus={mode === 'text' && !!text}>
          {saving && <Loader2 className="animate-spin" aria-hidden />}
          Save
        </Button>
      </footer>
    </form>
  );
}
