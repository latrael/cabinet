import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { Ellipsis, FileCode, History, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { api, type Item } from '../lib/api.ts';
import { relTime } from '../lib/meta.ts';
import { toast } from '../lib/store.ts';
import { Menu, type MenuEntry } from '../ui/menus.tsx';
import { Button, IconButton } from '../ui/ui.tsx';

interface Commit {
  hash: string;
  date: string;
  author: string;
  message: string;
}

const failed = (e: Error) => toast(e.message, { tone: 'error', ms: 6000 });

/** The "…" menu of a page: its own entries, then its file, its history and deleting it. */
export function PageMenu({ item, entries, quiet, onDelete }: { item: Item; entries: MenuEntry[]; /** A small button, not a raised one. */ quiet?: boolean; onDelete: () => void }) {
  const [raw, setRaw] = useState<string | null>(null);
  const [history, setHistory] = useState<Commit[] | null>(null);
  const url = ((item.frontmatter as Record<string, unknown>).source as { url?: string } | undefined)?.url;
  const path = `/api/items/${encodeURIComponent(item.id)}`;
  return (
    <>
      <Menu
        align="end"
        entries={[
          ...entries,
          'line',
          { label: 'Show Markdown file', icon: FileCode, run: () => void api<string>(`${path}/raw`).then(setRaw, failed) },
          { label: 'History', icon: History, run: () => void api<{ commits: Commit[] }>(`${path}/history`).then((r) => setHistory(r.commits), failed) },
          !!url && { label: 'Fetch the page again', icon: RefreshCw, run: () => void api(`${path}/refetch`, { method: 'POST' }).then(() => toast('Reading the page again…'), failed) },
          { label: 'Suggest tags and links', icon: Sparkles, run: () => void api(`${path}/enrich`, { method: 'POST' }).then(() => toast('Asking the local model for suggestions…'), failed) },
          'line',
          { label: 'Delete', icon: Trash2, danger: true, run: onDelete },
        ]}
      >
        {quiet ? <IconButton icon={Ellipsis} label="More" /> : <Button icon={Ellipsis} aria-label="More" title="More" />}
      </Menu>
      <Dialog.Root open={raw !== null} onOpenChange={(o) => !o && setRaw(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="pg-veil" />
          <Dialog.Content aria-describedby={undefined} className="pg-dialog">
            <Dialog.Title>{item.path}</Dialog.Title>
            <pre>{raw}</pre>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={history !== null} onOpenChange={(o) => !o && setHistory(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="pg-veil" />
          <Dialog.Content aria-describedby={undefined} className="pg-dialog">
            <Dialog.Title>History</Dialog.Title>
            {history?.length === 0 && <p>Nothing here yet. Changes are kept about 30 seconds after they happen.</p>}
            <ul>
              {history?.map((c) => (
                <li key={c.hash}>
                  {c.message}
                  <small>
                    {c.author}, {relTime(c.date)}
                  </small>
                </li>
              ))}
            </ul>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
