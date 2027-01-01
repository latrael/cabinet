import { DEFAULT_KINDS, type Kind } from '@cabinet/core/kinds';
import { api, type ItemDetail, type ItemSummary } from '../lib/api.ts';
import { onLibraryEvent } from '../lib/events.ts';

export type ResolvedRef = { kind: 'item'; item: ItemSummary } | { kind: 'folder'; path: string } | null;

/**
 * What `[[targets]]` point at, for the editor. Lookups are batched into one request, remembered,
 * and checked again when the library changes.
 */
class LinkResolver {
  /** The owner's kinds, for the tile in front of a link. */
  kinds: Kind[] = DEFAULT_KINDS;
  private day = '';
  private known = new Map<string, ResolvedRef>();
  private wanted = new Set<string>();
  private notes = new Map<string, Promise<ItemDetail | null>>();
  private subs = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private recheck: ReturnType<typeof setTimeout> | null = null;
  private listening = false;

  /** `undefined` while it is being looked up. */
  get(ref: string): ResolvedRef | undefined {
    this.listen();
    const known = this.known.get(ref);
    if (known === undefined && !this.wanted.has(ref)) {
      this.wanted.add(ref);
      this.timer ??= setTimeout(() => void this.fetch(), 10);
    }
    return known;
  }

  /** A whole note, for showing it inside another one. */
  note(id: string): Promise<ItemDetail | null> {
    this.listen();
    let p = this.notes.get(id);
    if (!p) {
      p = api<ItemDetail>(`/api/items/${encodeURIComponent(id)}`).catch(() => {
        this.notes.delete(id);
        return null;
      });
      this.notes.set(id, p);
    }
    return p;
  }

  /** Keep up with the kinds and with what day it is: links and dates look different then. */
  follow(kinds: Kind[], day: string) {
    if (kinds === this.kinds && day === this.day) return;
    this.kinds = kinds;
    this.day = day;
    this.notify();
  }

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }

  private async fetch() {
    this.timer = null;
    const refs = [...this.wanted];
    if (!refs.length) return;
    if (await this.load(refs)) this.notify();
    for (const r of refs) this.wanted.delete(r);
  }

  private async load(refs: string[]): Promise<boolean> {
    let changed = false;
    for (let i = 0; i < refs.length; i += 400) {
      try {
        const r = await api<{ refs: Record<string, ResolvedRef> }>('/api/notes/resolve', { method: 'POST', json: { refs: refs.slice(i, i + 400) } });
        for (const [ref, to] of Object.entries(r.refs)) {
          if (this.known.has(ref) && signature(this.known.get(ref)) === signature(to)) continue;
          this.known.set(ref, to);
          changed = true;
        }
      } catch {
        /* offline: the links stay as they are and are looked up again with the next change */
      }
    }
    return changed;
  }

  private listen() {
    if (this.listening) return;
    this.listening = true;
    onLibraryEvent((e) => {
      if (!['created', 'updated', 'deleted', 'renamed', 'folders', 'rebuilt'].includes(e.kind)) return;
      const embedded = e.kind === 'rebuilt' ? this.notes.size > 0 : !!e.id && this.notes.has(e.id);
      if (e.kind === 'rebuilt') this.notes.clear();
      else if (e.id) this.notes.delete(e.id);
      if (this.recheck) clearTimeout(this.recheck);
      this.recheck = setTimeout(async () => {
        const changed = await this.load([...this.known.keys()]);
        if (changed || embedded) this.notify();
      }, 200);
    });
  }

  private notify() {
    for (const fn of this.subs) fn();
  }
}

function signature(r: ResolvedRef | undefined): string {
  if (!r) return '';
  return r.kind === 'folder' ? `f:${r.path}` : [r.item.id, r.item.title, r.item.type, r.item.kind, r.item.updated].join('|');
}

export const linkResolver = new LinkResolver();
