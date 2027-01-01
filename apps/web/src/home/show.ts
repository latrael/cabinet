// What the blocks on Home show of the library, worked out from what is there.
import { fieldList, groupField, isResting, parseProgress, type Kind } from '@cabinet/core/kinds';
import type { HomeBlock } from '@cabinet/core/layout';
import type { ItemSummary } from '@cabinet/core/types';

/**
 * The items of a kind a block shows: those that are at the stage it asks for, what rests last. In a library
 * where nobody has said how things stand yet, those without a stage show instead of an empty block.
 */
export function pickItems(items: ItemSummary[], kind: Kind, where: HomeBlock['where'], limit: number): ItemSummary[] {
  const wanted = Object.entries(where ?? {});
  const passes = (i: ItemSummary) => wanted.every(([key, value]) => fieldList(i.fields?.[key]).some((v) => v.toLowerCase() === String(value).toLowerCase()));
  const group = groupField(kind);
  const rests = (i: ItemSummary) => (group && isResting(i.fields?.[group.id]) ? 1 : 0);
  const stage = group && where?.[group.id];
  const unsaid = (i: ItemSummary) => !!stage && !isResting(String(stage)) && !fieldList(i.fields?.[group!.id]).length;
  const found = items.filter(passes);
  return (found.length ? found : items.filter(unsaid))
    .sort((a, b) => rests(a) - rests(b))
    .slice(0, limit);
}

/** The line under a name on a card: the next step, or the first thing its kind says in words, or how it starts. */
export function cardLine(item: ItemSummary, kind: Kind): string {
  const words = kind.fields.filter((f) => f.type === 'text');
  const field = words.find((f) => f.id === 'next') ?? words[0];
  return (field && fieldList(item.fields?.[field.id]).join(', ')) || item.site || opening(item.excerpt ?? '');
}

/** How far along something is, going by its kind's progress field or else any field that says "4/12". */
export function progressOf(item: ItemSummary, kind: Kind | undefined): [done: number, total: number] | null {
  const keys = [...(kind?.fields ?? []).filter((f) => f.type === 'progress').map((f) => f.id), ...Object.keys(item.fields ?? {})];
  for (const k of keys) {
    const p = parseProgress(item.fields?.[k]);
    if (p) return p;
  }
  return null;
}

/** Begun or about to, and not set aside. */
export function isUnderWay(item: ItemSummary, kind: Kind): boolean {
  const p = progressOf(item, kind);
  const group = groupField(kind);
  return !!p && p[0] < p[1] && !(group && isResting(item.fields?.[group.id]));
}

/** How a page starts, as plain words: what the writing is marked up with is left out, and so is its list of what it goes with. */
export function opening(text: string): string {
  return text
    .replace(/(^|\s)Related(?= (- )?(\[\[)?[a-z0-9]+(-[a-z0-9]+)+(\]\])?:? )[\s\S]*$/, '')
    .replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, slug: string, name: string) => name || slug.replace(/-/g, ' '))
    .replace(/\[![^\]]*\][+-]?/g, ' ')
    .replace(/(^|\s)(?:[-*] )?\[[ xX]\](?=\s|…|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
