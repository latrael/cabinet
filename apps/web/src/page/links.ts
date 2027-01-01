// What links to an item and what it links to, as lists on a page show it.
import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSection, setSection, toPlainText } from '@cabinet/core/format';
import { kindOf, type Kind, type KindField } from '@cabinet/core/kinds';
import { extractLinks, isAttachmentTarget, linkKey } from '@cabinet/core/links';
import { api, type Backlink, type ItemDetail, type ItemSummary, type OutLink, type RelatedHit } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { editOpenText } from '../lib/open-text.ts';
import { toast } from '../lib/store.ts';
import { fieldsPointingAt } from './model.ts';

/**
 * A sentence with its links as you would say them: the words a link shows, the title of what it points at when that is
 * known, or else the words in its address.
 */
export function plainSentence(sentence: string, titles: ReadonlyMap<string, string> = new Map()): string {
  let out = '';
  let at = 0;
  for (const l of extractLinks(sentence)) {
    const name = l.target.replace(/\/$/, '').split('/').pop()!;
    out += sentence.slice(at, l.start) + (l.alias ?? titles.get(linkKey(l.target)) ?? (/\s/.test(name) ? name : name.replace(/-/g, ' ')));
    at = l.end;
  }
  return toPlainText(out + sentence.slice(at)).replace(/(?:^|\s)due:\d{4}-\d{2}(?:-\d{2})?(?=$|[\s.,;)])/, '');
}

/** An item that links here, once, with the sentence the link is in or the fields it is in. */
export interface LinkHere {
  item: ItemSummary;
  sentence?: string;
  fields: KindField[];
}

export function linksHere(backlinks: readonly Backlink[], here: { slug: string; title: string }, kinds: Kind[]): LinkHere[] {
  const titles = new Map([[linkKey(here.slug), here.title]]);
  const out = new Map<string, LinkHere>();
  for (const b of backlinks) {
    const row = out.get(b.item.id) ?? { item: b.item, fields: fieldsPointingAt(b.item, kindOf(b.item, kinds), here.slug) };
    if (b.context && !row.sentence) row.sentence = plainSentence(b.context, titles);
    out.set(b.item.id, row);
  }
  return [...out.values()].sort((a, b) => b.item.updated.localeCompare(a.item.updated));
}

/** What it links to, each once: not files, not itself. What isn't there yet comes last. */
export function linksFrom(outgoing: readonly OutLink[], id: string): OutLink[] {
  const seen = new Set<string>();
  const list = outgoing.filter((o) => {
    const key = o.item?.id ?? linkKey(o.target);
    if (seen.has(key) || o.item?.id === id || (!o.item && (isAttachmentTarget(o.target) || o.kind === 'embed'))) return false;
    seen.add(key);
    return true;
  });
  return [...list.filter((o) => o.item), ...list.filter((o) => !o.item)];
}

const detailKey = (id: string) => ['item-links', id] as const;

/** Kept fresh as the library changes. A page that is open already has a copy to start with. */
export function useLinks(id: string): ItemDetail | undefined {
  const qc = useQueryClient();
  const open = ['item-edit', id];
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => api<ItemDetail>(`/api/items/${encodeURIComponent(id)}`),
    initialData: () => qc.getQueryData<ItemDetail>(open),
    initialDataUpdatedAt: () => qc.getQueryState(open)?.dataUpdatedAt,
    staleTime: 10_000,
  }).data;
}

export function useLinksHere(id: string): LinkHere[] | undefined {
  const d = useLinks(id);
  const kinds = useKinds();
  return useMemo(() => d && linksHere(d.backlinks, d.item, kinds), [d, kinds]);
}

/** Items that name this one in a field of theirs, by kind. */
export function usePointingHere(id: string, slug: string): Array<{ kind: Kind; items: ItemSummary[] }> {
  const rows = useLinksHere(id);
  const kinds = useKinds();
  return useMemo(() => {
    const groups = new Map<string, { kind: Kind; items: ItemSummary[] }>();
    for (const { item, fields } of rows ?? []) {
      if (!fields.length) continue;
      const kind = kindOf(item, kinds);
      if (!groups.has(kind.id)) groups.set(kind.id, { kind, items: [] });
      groups.get(kind.id)!.items.push(item);
    }
    for (const g of groups.values()) g.items.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    return [...groups.values()];
    // `slug`: a renamed item is pointed at by its new name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, kinds, slug]);
}

/** Close in meaning or in words, and not linked yet. */
export const useRelated = (id: string) =>
  useQuery({ queryKey: ['related-item', id], queryFn: async () => (await api<{ hits: RelatedHit[] }>(`/api/items/${encodeURIComponent(id)}/related`)).hits, staleTime: 60_000 }).data;

/** The text with a link to this item under its "Related" heading, which goes before what was saved from the web. */
export function withRelated(body: string, slug: string): string {
  return setSection(body, 'Related', [getSection(body, 'Related'), `- [[${slug}]]`].filter(Boolean).join('\n'), { before: ['Content', 'Timestamps'] });
}

/** Link an item to another one: it gets a line under "Related" in its text. */
export function useLinkTo(id: string) {
  const qc = useQueryClient();
  return async (target: ItemSummary) => {
    try {
      const open = editOpenText(id, (body) => withRelated(body, target.slug));
      if (open) await open;
      else await api(`/api/items/${encodeURIComponent(id)}/link`, { method: 'POST', json: { targetId: target.id } });
      toast(`Linked to “${target.title}”`, { tone: 'ok' });
    } catch (e) {
      toast(`Couldn’t link that: ${(e as Error).message}`, { tone: 'error' });
    }
    void qc.invalidateQueries();
  };
}
