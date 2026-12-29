/**
 * Edits the server doesn't have yet, kept in the browser. Each open page writes its own, so two
 * tabs on one note can't overwrite each other's.
 */
export interface Draft {
  text: string;
  /** What the note said when these edits started. */
  base: string;
  title: string;
  /** The title before it was changed here. */
  baseTitle: string;
  /** When it was last typed in. */
  at: number;
}

/** Blank lines at either end are not kept in the file, so they don't count as a difference. */
const trim = (s: string) => s.replace(/^\n+/, '').trimEnd();
export const sameText = (a: string, b: string) => trim(a) === trim(b);
/** The text without the blank lines at its end. A last `- ` keeps its space, so you can type right after it. */
export const toEdit = (body: string) => body.replace(/\n+$/, '');

const PREFIX = 'cabinet.draft.';
const PAGE = Math.random().toString(36).slice(2, 10);
const mine = (id: string) => `${PREFIX}${id}~${PAGE}`;

function parse(json: string | null): Draft | null {
  try {
    const d = JSON.parse(json ?? 'null') as Draft | null;
    return d && [d.text, d.base, d.title, d.baseTitle].every((s) => typeof s === 'string') ? { ...d, at: Number(d.at) || 0 } : null;
  } catch {
    return null;
  }
}

/** Every draft of a note, the newest first. */
export function readDrafts(id: string): Array<Draft & { key: string }> {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(`${PREFIX}${id}~`))
      .flatMap((key) => {
        const d = parse(localStorage.getItem(key));
        return d ? [{ ...d, key }] : [];
      })
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** Keep this page's draft, or drop it (`null`). False when the browser has no room for it. */
export function writeDraft(id: string, draft: Omit<Draft, 'at'> | null): boolean {
  try {
    if (draft) localStorage.setItem(mine(id), JSON.stringify({ ...draft, at: Date.now() } satisfies Draft));
    else localStorage.removeItem(mine(id));
    return true;
  } catch {
    return false;
  }
}

/** Drop drafts that were taken over or are no longer needed. This page's own is kept. */
export function dropDrafts(id: string, keys: string[]) {
  for (const k of keys) if (k !== mine(id)) localStorage.removeItem(k);
}

/** Drop every draft of a note, or only the ones that say this. */
export function forgetDrafts(id: string, text?: string) {
  for (const d of readDrafts(id)) if (text === undefined || sameText(d.text, text)) localStorage.removeItem(d.key);
}
