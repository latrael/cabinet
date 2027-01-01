import { useRef, useState, type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { Link2, Loader2, Upload, X } from 'lucide-react';
import { api, type ItemSummary } from '../lib/api.ts';
import { pictureUrl, printRef, PRINTS } from '../lib/pictures.ts';
import { toast } from '../lib/store.ts';
import './ui.css';

/** Put a picture in the library. Returns its path, which is what a cover or a photo block says. */
export async function uploadPicture(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file, file.name || 'picture.png');
  return (await api<{ path: string }>('/api/notes/attachments', { method: 'POST', body: form })).path;
}

/** Pick a picture: one of the prints, one saved in Cabinet, a file or a web address. `children` is the button that opens it. */
export function PicturePicker({ children, value, onPick, onRemove }: { children: ReactElement; value?: string; onPick: (src: string) => void; /** Offers "No picture". */ onRemove?: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const saved = useQuery({
    queryKey: ['items', 'pictures'],
    queryFn: async () => (await api<{ items: ItemSummary[] }>('/api/items?type=image&status=inbox,library&sort=created&limit=8')).items,
    enabled: open,
  });
  const pick = (src: string) => {
    onPick(src);
    setOpen(false);
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      pick(await uploadPicture(f));
    } catch (e) {
      toast(`Couldn’t add that picture: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const mine = (saved.data ?? []).filter((i) => i.attachment);
  const choices = [...mine.map((i) => ({ src: i.attachment!, name: i.title })), ...PRINTS.map((p) => ({ src: printRef(p), name: `${p.title}, ${p.by}` }))];
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setAsking(false);
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="ui-pop" align="end" sideOffset={6} collisionPadding={8} aria-label="Pick a picture">
          <div className="ui-pictures">
            {choices.map((c) => (
              <button key={c.src} type="button" aria-label={c.name} title={c.name} aria-pressed={c.src === value} onClick={() => pick(c.src)}>
                <img src={pictureUrl(c.src, 160)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
          {asking ? (
            <form
              className="ui-pictures-foot"
              onSubmit={(e) => {
                e.preventDefault();
                const url = String(new FormData(e.currentTarget).get('url') ?? '').trim();
                if (/^https?:\/\/\S+$/i.test(url)) pick(url);
              }}
            >
              <input className="field !h-[28px] !text-[12.5px]" name="url" type="url" placeholder="https://" aria-label="Web address of a picture" autoFocus />
              <button className="btn btn-sm !h-[28px]">Use</button>
            </form>
          ) : (
            <div className="ui-pictures-foot">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => file.current?.click()}>
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} From this computer
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setAsking(true)}>
                <Link2 size={13} /> From a link
              </button>
              {onRemove && (
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => {
                    onRemove();
                    setOpen(false);
                  }}
                >
                  <X size={13} /> None
                </button>
              )}
            </div>
          )}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
