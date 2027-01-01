// How the owner arranged things: the blocks on Home and what is pinned in the sidebar.
// Kept in `.cabinet/layout.json`. Pure module (no Node imports), shared with the web app.

/**
 * Something in Cabinet, as one piece of text. Pins, lists of pages and tabs all use these:
 * `item:<id>`, `kind:project`, `canvas:main`, `day:2026-12-31`, `folder:Econ 101`, `search:status:parked`,
 * or a place on its own, such as `home` or `tasks` (see PLACES).
 */
export type Ref = string;

export const REF_TYPES = ['item', 'kind', 'canvas', 'day', 'folder', 'search'] as const;
export type RefType = (typeof REF_TYPES)[number];
export const PLACES = ['home', 'today', 'tasks', 'library', 'folders', 'inbox', 'canvases', 'graph', 'chat', 'profile', 'settings'] as const;
export type Place = (typeof PLACES)[number];

export function parseRef(ref: Ref): { type: RefType; value: string } | { type: 'place'; value: Place } | null {
  if ((PLACES as readonly string[]).includes(ref)) return { type: 'place', value: ref as Place };
  const at = ref.indexOf(':');
  const type = ref.slice(0, at) as RefType;
  const value = ref.slice(at + 1);
  return at > 0 && REF_TYPES.includes(type) && value.trim() ? { type, value } : null;
}

export const BLOCK_TYPES = ['photo', 'today', 'pages', 'kind', 'tasks', 'found', 'progress', 'inbox', 'calendar', 'canvas', 'text', 'past'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/**
 * One block on Home. What each type uses:
 * - `photo`: `src` (an attachment path, a web address or `print:wave`), `height` in pixels, `y` (0–100, which part shows)
 * - `today`: the date and today's note
 * - `pages`: `title`, `items` (refs), a directory picked by hand
 * - `kind`: `kind`, `title`, `view` (`cards` or `list`), `where` (`{ stage: 'Active' }`), `limit`
 * - `tasks`: `title`, `limit`, what is on deck
 * - `found`: what Cabinet or an agent found for you
 * - `progress`: `item` (a ref), or whatever has a progress field
 * - `inbox`: `limit`, what just came in
 * - `calendar`: the month
 * - `canvas`: `canvas` (its slug), `height`
 * - `text`: `text`, Markdown
 * - `past`: something you saved a while ago
 * A type or a property Cabinet doesn't know is kept as it is.
 */
export interface HomeBlock {
  id: string;
  type: BlockType | (string & {});
  title?: string;
  src?: string;
  height?: number;
  y?: number;
  items?: Ref[];
  item?: Ref;
  kind?: string;
  view?: 'cards' | 'list';
  where?: Record<string, string>;
  limit?: number;
  canvas?: string;
  text?: string;
  [key: string]: unknown;
}

export interface HomeColumn {
  /** Its share of the width, next to the others. */
  width: number;
  blocks: HomeBlock[];
}

export interface Layout {
  pins: Ref[];
  home: HomeColumn[];
}

export const MAX_COLUMNS = 4;

/** Home before anyone arranged it. Blocks with nothing to show stay out of the way. */
export function defaultLayout(): Layout {
  return {
    pins: [],
    home: [
      {
        width: 0.82,
        blocks: [
          { id: 'photo-1', type: 'photo', src: 'print:wave', height: 236 },
          { id: 'inbox', type: 'inbox', title: 'Just in', limit: 4 },
          { id: 'ideas', type: 'kind', kind: 'idea', title: 'Ideas', view: 'list', limit: 5 },
        ],
      },
      {
        width: 1.62,
        blocks: [
          { id: 'banner', type: 'photo', src: 'print:fuji', height: 168 },
          { id: 'today', type: 'today' },
          { id: 'deck', type: 'tasks', title: 'On deck', limit: 6 },
          { id: 'working', type: 'kind', kind: 'project', title: 'Working on', view: 'cards', where: { stage: 'Active' }, limit: 3 },
        ],
      },
      {
        width: 0.95,
        blocks: [
          { id: 'progress', type: 'progress' },
          { id: 'found', type: 'found' },
          { id: 'calendar', type: 'calendar' },
          { id: 'past', type: 'past' },
        ],
      },
    ],
  };
}

const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);

/** The next free id for a block of this type: `photo-3`. */
export function newBlockId(type: string, home: HomeColumn[]): string {
  const taken = new Set(home.flatMap((c) => c.blocks.map((b) => b.id)));
  for (let n = 1; ; n++) if (!taken.has(`${type}-${n}`)) return `${type}-${n}`;
}

/** Whether a file holds a layout at all. What is in it can still need cleaning. */
export function isLayout(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const { pins, home } = raw as Record<string, unknown>;
  return [pins, home].every((v) => v === undefined || Array.isArray(v));
}

/** A layout as it comes from the file, the app or an agent, made safe to use. Keys it doesn't know stay. */
export function cleanLayout(raw: unknown): Layout {
  const r = (raw ?? {}) as Record<string, unknown>;
  const refs = (v: unknown, max: number): Ref[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && !!parseRef(x)))].slice(0, max);
  const home: HomeColumn[] = [];
  const seen = new Set<string>();
  for (const c of (Array.isArray(r.home) ? r.home : []).slice(0, MAX_COLUMNS)) {
    const col = (Array.isArray(c) ? { blocks: c } : (c ?? {})) as Record<string, unknown>;
    const blocks: HomeBlock[] = [];
    for (const b of Array.isArray(col.blocks) ? col.blocks : []) {
      if (!b || typeof b !== 'object' || typeof (b as HomeBlock).type !== 'string') continue;
      const block = { ...(b as HomeBlock) };
      if (typeof block.id !== 'string' || !block.id || seen.has(block.id)) {
        for (let n = 1; ; n++) if (!seen.has((block.id = `${block.type}-${n}`))) break;
      }
      seen.add(block.id);
      if (block.height !== undefined) block.height = num(block.height, 60, 900);
      if (block.limit !== undefined) block.limit = num(block.limit, 1, 50);
      if (block.y !== undefined) block.y = num(block.y, 0, 100);
      if (block.items !== undefined) block.items = refs(block.items, 60);
      for (const key of ['title', 'src', 'item', 'kind', 'canvas', 'text'] as const) {
        const v: unknown = block[key];
        if (typeof v === 'number') block[key] = String(v);
        else if (typeof v !== 'string') delete block[key];
      }
      if (block.view !== undefined && block.view !== 'cards' && block.view !== 'list') delete block.view;
      if (block.where !== undefined) {
        const asked = Object.entries(block.where && typeof block.where === 'object' ? block.where : {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v));
        block.where = Object.fromEntries(asked.map(([k, v]) => [k, String(v)]));
      }
      blocks.push(block);
    }
    home.push({ ...col, width: num(col.width, 0.4, 4) ?? 1, blocks });
  }
  return { ...r, pins: refs(r.pins, 60), home: home.length ? home : defaultLayout().home };
}

/** Everything a layout points at that is an item, so its titles can be fetched together. */
export function layoutRefs(layout: Layout): Ref[] {
  return [...new Set([...layout.pins, ...layout.home.flatMap((c) => c.blocks.flatMap((b) => [...(b.items ?? []), ...(b.item ? [b.item] : [])]))])];
}
