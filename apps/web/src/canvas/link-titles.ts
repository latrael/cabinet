// `[[links]]` in text cards show the linked item's title. The canvas resolves every link
// target in its text cards through `/api/resolve` (cached per target, refreshed by library
// events like every other query) and hands the result to the cards through a context.

import { createContext, useContext, useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { isKnownCanvasNode, type CanvasNode } from '@cabinet/core/canvas';
import { linkKey } from '@cabinet/core/links';
import { api } from '../lib/api.ts';
import type { Resolver } from '../lib/markdown.ts';

const NONE: Resolver = () => null;

/** Resolves a wikilink target to its item, or null while unknown or not in the library. */
export const LinkTitlesContext = createContext<Resolver>(NONE);

export function useLinkTitles(): Resolver {
  return useContext(LinkTitlesContext);
}

/** The targets of the `[[links]]` in a text (not `![[embeds]]`), without `#heading` or `|alias`. */
export function wikiTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<!!)\[\[([^\]\n]+?)\]\]/g)) {
    const target = m[1].split('|')[0].split('#')[0].trim();
    if (target) out.push(target);
  }
  return out;
}

/** One resolver for every link in the canvas's text cards. */
export function useCanvasLinkTitles(nodes: readonly CanvasNode[]): Resolver {
  const keys = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) if (isKnownCanvasNode(n) && n.type === 'text' && n.text.includes('[[')) for (const t of wikiTargets(n.text)) set.add(linkKey(t));
    return [...set].sort();
  }, [nodes]);
  const results = useQueries({
    queries: keys.map((key) => ({
      queryKey: ['canvas-link', key],
      queryFn: async () => {
        const r = await api<{ id: string | null; item: { id: string; title: string } | null }>(`/api/resolve?ref=${encodeURIComponent(key)}`);
        return r.item ? { id: r.item.id, title: r.item.title } : null;
      },
      staleTime: 60_000,
    })),
  });
  const signature = results.map((r) => (r.data ? `${r.data.id}:${r.data.title}` : '')).join('\n');
  return useMemo(() => {
    if (!keys.length) return NONE;
    const map = new Map<string, { id: string; title: string }>();
    keys.forEach((k, i) => {
      const d = results[i]?.data;
      if (d) map.set(k, d);
    });
    return (target: string) => map.get(linkKey(target)) ?? null;
    // `signature` captures every change to the results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, signature]);
}
