// Changing things from a list: shown at once, and put back with a message when it couldn't be saved.
import { useMemo } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { groupField, kindForType, shortTitle, type Kind, type KindView } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { ApiError } from '../lib/api.ts';
import { kindsQuery, refuseKind, saveKinds, setFrontmatter, type KindsView } from '../lib/base.ts';
import { toast } from '../lib/store.ts';
import { aName } from './list.ts';

const LISTS = { queryKey: ['items', 'kind'] };

async function change(qc: QueryClient, item: ItemSummary, show: (list: ItemSummary[]) => ItemSummary[], frontmatter: Record<string, unknown>): Promise<boolean> {
  await qc.cancelQueries(LISTS);
  qc.setQueriesData<ItemSummary[]>(LISTS, (l) => l && show(l));
  try {
    await setFrontmatter(item.id, frontmatter);
    return true;
  } catch (e) {
    toast(`Couldn’t change “${item.title}”: ${(e as Error).message}`, { tone: 'error', ms: 6000 });
    void qc.invalidateQueries(LISTS);
    return false;
  }
}

export function useListEdits() {
  const qc = useQueryClient();
  return useMemo(
    () => ({
      /** Say something else in a field. `null` takes it out. */
      setField: (item: ItemSummary, field: string, value: string | null) => {
        const { [field]: _was, ...rest } = item.fields ?? {};
        const next: ItemSummary = { ...item, updated: new Date().toISOString(), fields: value === null ? rest : { ...rest, [field]: value } };
        return change(qc, item, (l) => l.map((i) => (i.id === item.id ? next : i)), { [field]: value });
      },
      /** Make it another kind of thing. */
      setKind: async (item: ItemSummary, kind: Kind, from: Kind, kinds: Kind[]) => {
        const back: Record<string, unknown> = { kind: item.kind ?? null };
        const set: Record<string, unknown> = { kind: kindForType(item.type, kinds) === kind.id ? null : kind.id };
        // A stage the new kind doesn't have would leave it in a column of its own.
        const group = groupField(kind);
        const stage = group && item.fields?.[group.id];
        if (group && stage !== undefined && !group.options?.some((o) => o.name === stage)) {
          set[group.id] = group.options?.[0]?.name ?? null;
          back[group.id] = stage;
        }
        if (!(await change(qc, item, (l) => l.filter((i) => i.id !== item.id), set))) return;
        // It was said out loud: don't ask whether it is one after all.
        if (set.kind === null) void refuseKind([item.id]).catch(() => {});
        toast(`“${shortTitle(item.title, from)}” is ${aName(kind)} now`, { action: { label: 'Undo', run: () => void setFrontmatter(item.id, back).catch((e: Error) => toast(e.message, { tone: 'error' })) } });
      },
    }),
    [qc],
  );
}

/** Each kind opens the way it was looked at last. */
export async function saveView(qc: QueryClient, kind: string, view: KindView) {
  const withView = (v: KindsView): KindsView => ({ ...v, kinds: v.kinds.map((k) => (k.id === kind ? { ...k, view } : k)) });
  const save = async () => {
    const now = withView(await qc.ensureQueryData(kindsQuery));
    qc.setQueryData(kindsQuery.queryKey, now);
    const { hash } = await saveKinds(now.kinds, now.hash);
    qc.setQueryData<KindsView>(kindsQuery.queryKey, (v) => v && { ...v, hash });
  };
  try {
    try {
      await save();
    } catch (e) {
      // Changed somewhere else meanwhile: on top of that, then.
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      await qc.fetchQuery({ ...kindsQuery, staleTime: 0 });
      await save();
    }
  } catch (e) {
    toast(`Couldn’t remember that view: ${(e as Error).message}`, { tone: 'error' });
  }
}
