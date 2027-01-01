// The text of what is open in an editor. A change made from outside it (a ticked task, a new one, a link) goes into that
// text, so it can't collide with what is being typed. Anything that isn't open is changed on the server.

export interface OpenText {
  read: () => string;
  /** Replaces the text when it is another one, and saves it. */
  write: (text: string) => Promise<void>;
}

const open = new Map<string, OpenText>();

/** `keys`: the item's id, and `day:2026-12-31` for a daily note. Returns a function that lets go of it. */
export function holdText(keys: string[], text: OpenText): () => void {
  for (const k of keys) open.set(k, text);
  return () => {
    for (const k of keys) if (open.get(k) === text) open.delete(k);
  };
}

/** Change the text if it is open; done when it is saved. Null when it isn't open, or the change doesn't fit it (`null`): then ask the server. */
export function editOpenText(key: string, change: (text: string) => string | null): Promise<void> | null {
  const held = open.get(key);
  if (!held) return null;
  const next = change(held.read());
  return next === null ? null : held.write(next);
}
