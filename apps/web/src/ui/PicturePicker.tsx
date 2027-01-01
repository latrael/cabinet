import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { Link2, Loader2, Upload, X } from 'lucide-react';
import { api, type ItemSummary } from '../lib/api.ts';
import { NO_COVER, pictureUrl, printRef, PRINTS } from '../lib/pictures.ts';
import { toast } from '../lib/store.ts';
import { Button } from './ui.tsx';
import './ui.css';

/** Put a picture in the library. Returns its path, which is what a cover or a photo block says. */
export async function uploadPicture(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file, file.name || 'picture.png');
  return (await api<{ path: string }>('/api/notes/attachments', { method: 'POST', body: form })).path;
}

/** Whether there is a picture at an address. */
const opens = (src: string) =>
  new Promise<boolean>((done) => {
    const img = new Image();
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = pictureUrl(src, 480);
  });

interface Choice {
  src: string;
  name: string;
}

const ACROSS = 4;
/** The arrow keys go from picture to picture, also over the line between the saved ones and the prints. */
function onArrow(e: KeyboardEvent<HTMLElement>) {
  const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -ACROSS, ArrowDown: ACROSS }[e.key];
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.ui-pictures button')];
  const at = all.indexOf(e.target as HTMLElement);
  if (!by || at < 0) return;
  e.preventDefault();
  all[at + by]?.focus();
}

function Pictures({ choices, value, onPick }: { choices: Choice[]; value?: string; onPick: (src: string) => void }) {
  return (
    <div className="ui-pictures">
      {choices.map((c) => (
        <button key={c.src} type="button" aria-label={c.name} title={c.name} aria-pressed={c.src === value} onClick={() => onPick(c.src)}>
          <img src={pictureUrl(c.src, 160)} alt="" loading="lazy" draggable={false} />
        </button>
      ))}
    </div>
  );
}

/** Pick a picture: one of the prints, one saved in Cabinet, a file or a web address. `children` is the button that opens it. */
export function PicturePicker({ children, value, onPick, onRemove }: { children: ReactElement; value?: string; onPick: (src: string) => void; /** Offers "None". */ onRemove?: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const saved = useQuery({
    queryKey: ['items', 'pictures'],
    queryFn: async () => (await api<{ items: ItemSummary[] }>('/api/items?type=image&status=inbox,library&sort=created&limit=8')).items,
    enabled: open,
  });
  const show = (o: boolean) => {
    setOpen(o);
    setAsking(false);
    setOver(false);
  };
  const pick = (src: string) => {
    onPick(src);
    show(false);
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast(`“${f.name}” isn’t a picture`, { tone: 'error' });
    setBusy(true);
    try {
      pick(await uploadPicture(f));
    } catch (e) {
      toast(`Couldn’t add that picture: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const use = async (text: string) => {
    const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    setBusy(true);
    const there = URL.canParse(url) && (await opens(url));
    setBusy(false);
    if (there) pick(url);
    else toast('There is no picture at that address. Copy the address of the picture itself, not of the page it is on.', { tone: 'error', ms: 6000 });
  };

  const mine: Choice[] = (saved.data ?? []).flatMap((i) => (i.attachment ? [{ src: i.attachment, name: i.title }] : []));
  const prints: Choice[] = PRINTS.map((p) => ({ src: printRef(p), name: `${p.title}, ${p.by}, ${p.year}` }));
  // The one it has now, when that came from somewhere else.
  if (value && value !== NO_COVER && saved.data && ![...mine, ...prints].some((c) => c.src === value)) mine.unshift({ src: value, name: 'The picture it has now' });

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="ui-pop ui-picker"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Pick a picture"
          data-over={over || undefined}
          onKeyDown={onArrow}
          onPaste={(e) => {
            const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'));
            if (!f) return;
            e.preventDefault();
            e.stopPropagation();
            void upload(f);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            setOver(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(false);
            void upload(e.dataTransfer.files[0]);
          }}
        >
          {mine.length > 0 && (
            <>
              <div className="ui-menu-head">Saved in Cabinet</div>
              <Pictures choices={mine} value={value} onPick={pick} />
              <div className="ui-menu-head">Prints</div>
            </>
          )}
          <Pictures choices={prints} value={value} onPick={pick} />
          {asking ? (
            <form
              className="ui-pictures-foot"
              onSubmit={(e) => {
                e.preventDefault();
                const text = String(new FormData(e.currentTarget).get('url') ?? '').trim();
                if (text) void use(text);
              }}
            >
              <div className="ui-group">
                <Link2 strokeWidth={1.8} aria-hidden />
                <input name="url" inputMode="url" placeholder="Address of a picture" aria-label="Address of a picture" autoComplete="off" autoFocus />
              </div>
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                Use
              </Button>
            </form>
          ) : (
            <div className="ui-pictures-foot">
              <button type="button" className="ui-menu-item" disabled={busy} onClick={() => file.current?.click()}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload strokeWidth={1.8} aria-hidden />}
                Upload
              </button>
              <button type="button" className="ui-menu-item" onClick={() => setAsking(true)}>
                <Link2 strokeWidth={1.8} aria-hidden />
                From a link
              </button>
              {onRemove && (
                <button
                  type="button"
                  className="ui-menu-item ml-auto"
                  aria-pressed={!value || value === NO_COVER}
                  onClick={() => {
                    onRemove();
                    show(false);
                  }}
                >
                  <X strokeWidth={1.8} aria-hidden />
                  None
                </button>
              )}
            </div>
          )}
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              // So the same file can be picked again after it failed.
              e.target.value = '';
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
