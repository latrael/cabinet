// What a page is linked to, as lists. Each takes the id of an item, so any page can show them.
import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Link2, Plus, Sparkles, X } from 'lucide-react';
import { folderFromTarget, folderOfPath, isFolderTarget } from '@cabinet/core/notes';
import { api, type ItemSummary, type Suggestion } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { editOpenText } from '../lib/open-text.ts';
import { toast } from '../lib/store.ts';
import { useNoteActions } from '../notes/actions.ts';
import { Button, IconButton, Tile } from '../ui/ui.tsx';
import { linksFrom, useLinks, useLinksHere, useLinkTo, useRelated } from './links.ts';
import './page.css';

/** One thing on a line of its own: its title, its kind, and a few words about it. */
export function LinkRow({ item, children, action }: { item: ItemSummary; children?: ReactNode; action?: ReactNode }) {
  const { ref, title, icon, color, kind } = itemInfo(item, useKinds());
  return (
    <li className="pg-lnk">
      <RefLink to={ref} item={item}>
        <b>{title}</b>
        <span className="pg-kind">
          <Tile icon={icon} color={color} size="xs" />
          {kind?.name}
        </span>
        {children && <p>{children}</p>}
      </RefLink>
      {action}
    </li>
  );
}

/** What links here, with the sentence each link is in. */
export function LinksHere({ id }: { id: string }) {
  const rows = useLinksHere(id);
  if (!rows) return null;
  if (!rows.length) return <p className="pg-none">Nothing links here yet. Type [[ and this page’s name in another note to link to it.</p>;
  return (
    <ul>
      {rows.map(({ item, sentence, fields }) => (
        <LinkRow key={item.id} item={item}>
          {sentence ?? (fields.length ? `Under ${fields.map((f) => `“${f.label}”`).join(' and ')}` : undefined)}
        </LinkRow>
      ))}
    </ul>
  );
}

/** What this item links to. A name that nothing has yet can be made into a note. */
export function LinksFrom({ id }: { id: string }) {
  const d = useLinks(id);
  const actions = useNoteActions();
  if (!d) return null;
  const rows = linksFrom(d.outgoing, d.item.id);
  if (!rows.length) return <p className="pg-none">This page doesn’t link to anything yet. Type [[ in its text.</p>;
  return (
    <ul>
      {rows.map((o) => {
        if (o.item) return <LinkRow key={o.item.id} item={o.item} />;
        const folder = isFolderTarget(o.target) ? folderFromTarget(o.target) : null;
        return (
          <li key={o.target} className="pg-lnk">
            {folder ? (
              <RefLink to={`folder:${folder}`}>
                <b>{folder}</b>
                <span className="pg-kind">
                  <Tile icon="folder" color="gray" size="xs" />
                  Folder
                </span>
              </RefLink>
            ) : (
              <>
                <span>
                  <b className="ui-muted">{o.target}</b>
                  <p>Not written yet</p>
                </span>
                <Button icon={Plus} onClick={() => void actions.follow(o.target, { folder: d.item.type === 'note' ? folderOfPath(d.item.path) : undefined })}>
                  Create
                </Button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Items that are close to this one and not linked to it yet, each with a button to link them. */
export function MightBelong({ id, limit = 6 }: { id: string; limit?: number }) {
  const hits = useRelated(id);
  const link = useLinkTo(id);
  if (!hits) return null;
  if (!hits.length) return <p className="pg-none">Nothing else is close to this yet. It fills in as you write and save more.</p>;
  return (
    <ul>
      {hits.slice(0, limit).map(({ item, reason }) => (
        <LinkRow
          key={item.id}
          item={item}
          action={
            <Button icon={Link2} onClick={() => void link(item)} aria-label={`Link to ${item.title}`}>
              Link
            </Button>
          }
        >
          {item.excerpt ?? item.why ?? (reason === 'similar meaning' ? 'Close in meaning' : 'Shares words with this')}
        </LinkRow>
      ))}
    </ul>
  );
}

const TABS = [
  ['here', 'Links here'],
  ['related', 'Might belong together'],
  ['from', 'Links from here'],
] as const;
type Tab = (typeof TABS)[number][0];

/** The three lists under a page's text, one at a time. */
export function PageLinks({ id }: { id: string }) {
  const [tab, setTab] = useState<Tab>('here');
  const d = useLinks(id);
  const count: Record<Tab, number | undefined> = { here: useLinksHere(id)?.length, related: useRelated(id)?.slice(0, 6).length, from: d && linksFrom(d.outgoing, d.item.id).length };
  return (
    <section className="pg-links" aria-label="Links">
      <div className="pg-tabs">
        {TABS.map(([t, label]) => (
          <button key={t} type="button" className="ui-vtab" aria-pressed={t === tab} onClick={() => setTab(t)}>
            {label}
            {count[t] !== undefined && <span className="ui-muted">{count[t]}</span>}
          </button>
        ))}
      </div>
      <div hidden={tab !== 'here'} data-testid="backlinks">
        <LinksHere id={id} />
      </div>
      <div hidden={tab !== 'related'} data-testid="related">
        <MightBelong id={id} />
      </div>
      <div hidden={tab !== 'from'} data-testid="outgoing">
        <LinksFrom id={id} />
      </div>
    </section>
  );
}

// ------------------------------------------------------------ suggestions

const said = (s: Suggestion): ReactNode => {
  switch (s.kind) {
    case 'tags':
      return `Tag it ${(s.payload.tags as string[]).join(', ')}`;
    case 'summary':
      return `Summary: “${s.payload.summary}”`;
    case 'link':
      return (
        <>
          Link to <b>{s.payload.title}</b>
          {s.payload.reason && <span className="ui-muted"> {s.payload.reason}</span>}
        </>
      );
    case 'collection':
      return `Put it in the collection “${s.payload.collection}”`;
    case 'triage':
      return s.payload.label ?? s.payload.action;
    default:
      return JSON.stringify(s.payload);
  }
};

/** What the local model proposes for an item. Nothing changes until you accept. */
export function Suggestions({ id, list }: { id: string; list: Suggestion[] }) {
  const qc = useQueryClient();
  const act = async (s: Suggestion, action: 'accept' | 'dismiss') => {
    try {
      // What was just typed is saved first: accepting a link adds a line to the text.
      await editOpenText(id, (text) => text);
      await api(`/api/suggestions/${s.id}/${action}`, { method: 'POST' });
      if (action === 'accept') toast('Added to the page', { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
    void qc.invalidateQueries();
  };
  if (!list.length) return null;
  return (
    <section className="pg-suggest" data-testid="suggestions" data-item-id={id} aria-label="Suggestions">
      <h3>
        <Sparkles strokeWidth={1.8} aria-hidden /> Suggestions <small>Nothing changes until you accept one.</small>
      </h3>
      <ul>
        {list.map((s) => (
          <li key={s.id}>
            <span>{said(s)}</span>
            <IconButton icon={Check} label="Accept suggestion" onClick={() => void act(s, 'accept')} />
            <IconButton icon={X} label="Dismiss suggestion" onClick={() => void act(s, 'dismiss')} />
          </li>
        ))}
      </ul>
    </section>
  );
}
