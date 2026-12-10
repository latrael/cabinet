// Create, rename, duplicate and delete canvases from anywhere in the app, keeping the
// sidebar and the list page up to date without a reload.

import { useCallback } from 'react';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { canvasKeys, createCanvas, deleteCanvas, duplicateCanvas, listCanvases, renameCanvas, type CanvasDetail, type CanvasSummary } from '../lib/api.ts';
import { toast } from '../lib/store.ts';
import { clearPending } from './autosave.ts';
import { uniqueCanvasName } from './format.ts';

/** Most recently edited first (the sidebar order). */
export function byRecent(list: CanvasSummary[]): CanvasSummary[] {
  return [...list].sort((a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name));
}

export function useCanvasActions() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();

  const names = useCallback(async (except?: string) => {
    const list = qc.getQueryData<CanvasSummary[]>(canvasKeys.list) ?? (await qc.fetchQuery({ queryKey: canvasKeys.list, queryFn: listCanvases }));
    return (list ?? []).filter((c) => c.slug !== except).map((c) => c.name);
  }, [qc]);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: canvasKeys.list }), [qc]);
  const onCanvas = (slug: string) => router.state.location.pathname === `/canvases/${encodeURIComponent(slug)}` || router.state.location.pathname === `/canvases/${slug}`;

  /** Create a canvas (numbering duplicate names) and open it. */
  const create = useCallback(
    async (name: string) => {
      const created = await createCanvas(uniqueCanvasName(name, await names()));
      await refresh();
      await navigate({ to: '/canvases/$slug', params: { slug: created.slug } });
      return created;
    },
    [names, navigate, refresh],
  );

  const rename = useCallback(
    async (slug: string, name: string): Promise<CanvasDetail> => {
      const renamed = await renameCanvas(slug, uniqueCanvasName(name, await names(slug)));
      if (renamed.slug !== slug) clearPending(slug);
      await refresh();
      if (renamed.slug !== slug && onCanvas(slug)) await navigate({ to: '/canvases/$slug', params: { slug: renamed.slug }, replace: true });
      return renamed;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names, navigate, refresh],
  );

  const duplicate = useCallback(
    async (slug: string, opts: { open?: boolean } = {}) => {
      const source = (qc.getQueryData<CanvasSummary[]>(canvasKeys.list) ?? []).find((c) => c.slug === slug);
      const copy = await duplicateCanvas(slug, source ? uniqueCanvasName(`${source.name} copy`, await names()) : undefined);
      await refresh();
      if (opts.open) await navigate({ to: '/canvases/$slug', params: { slug: copy.slug } });
      else toast(`Duplicated as ${copy.name}`, { tone: 'ok', action: { label: 'Open', run: () => void navigate({ to: '/canvases/$slug', params: { slug: copy.slug } }) } });
      return copy;
    },
    [names, navigate, qc, refresh],
  );

  const remove = useCallback(
    async (slug: string, opts: { leave?: boolean } = {}) => {
      const wasOpen = onCanvas(slug);
      await deleteCanvas(slug);
      clearPending(slug);
      qc.setQueryData<CanvasSummary[]>(canvasKeys.list, (list) => list?.filter((c) => c.slug !== slug));
      await refresh();
      if (opts.leave || wasOpen) await navigate({ to: '/canvases' });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate, qc, refresh],
  );

  return { create, rename, duplicate, remove };
}
