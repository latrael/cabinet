// What is typed in a search field. A filter that is finished leaves the text and sits in front of it, and one kind
// on its own is the chip that is chosen. All of it written out again is what an address or a pin keeps.
import { parseFind, type FindFilter, type FindQuery } from '@cabinet/core/find';
import type { Kind } from '@cabinet/core/kinds';

export interface Typed {
  /** The chosen chip: a kind's id, `canvas` or `task`. */
  kind: string | null;
  /** As they were typed: `#making`, `status:parked`. */
  filters: string[];
  text: string;
}

export const NOTHING: Typed = { kind: null, filters: [], text: '' };
export const isEmpty = (t: Typed) => !t.kind && !t.filters.length && !t.text.trim();

const oneKind = (f: FindFilter) => f.key === 'kind' && !f.not;

/** Take the finished filters out of the text. One at the very end is still being typed, unless `all`. */
export function settle(t: Typed, kinds: Kind[], today: string, all = false): Typed {
  const q = parseFind(t.text, kinds, today);
  const done = q.filters.filter((f) => all || f.at[1] < t.text.length);
  if (!done.length) return t;
  let text = '';
  let from = 0;
  for (const f of done) {
    text += t.text.slice(from, f.at[0]);
    from = f.at[1];
  }
  text = (text + t.text.slice(from)).replace(/\s{2,}/g, ' ').trimStart();
  // Two kinds at once can't be one chip.
  const named = done.filter(oneKind);
  const others = t.filters.some((raw) => parseFind(`${raw} `, kinds, today).filters.some(oneKind));
  const chip = named.length === 1 && !others && (!t.kind || t.kind === named[0].value) ? named[0] : undefined;
  return {
    kind: chip ? chip.value : named.length ? null : t.kind,
    filters: [...new Set([...t.filters, ...(named.length && !chip && t.kind ? [`kind:${t.kind}`] : []), ...done.filter((f) => f !== chip).map((f) => t.text.slice(...f.at))])],
    text,
  };
}

/** A search as it is kept in an address or a pin, taken apart. */
export const readTyped = (input: string, kinds: Kind[], today: string, kind: string | null = null): Typed => settle({ kind, filters: [], text: input }, kinds, today, true);

/** What goes to the server. The chip goes separately: the other chips still say how much they have. */
export const typedText = (t: Typed): string => [...t.filters, t.text.trim()].filter(Boolean).join(' ');

/** All of it, for an address or a pin. */
export const writeTyped = (t: Typed): string => [t.kind ? `kind:${t.kind}` : '', typedText(t)].filter(Boolean).join(' ');

/** With the filter at the end of the text finished: `#ba` becomes `#baking`. */
export function complete(t: Typed, q: FindQuery, insert: string, kinds: Kind[], today: string): Typed {
  const text = t.text.slice(0, q.typing ? q.typing.at[0] : t.text.length);
  return settle({ ...t, text: `${text}${insert} ` }, kinds, today);
}

/** ⌫ with nothing in the field. */
export const dropLast = (t: Typed): Typed => (t.filters.length ? { ...t, filters: t.filters.slice(0, -1) } : { ...t, kind: null });
