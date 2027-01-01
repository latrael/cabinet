// MCP tools for what the owner sees first: get_home and edit_home, the blocks on Home and the pins in the sidebar.
// Agents change one thing at a time and never send the whole layout, so they can't lose a part of it.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { BLOCK_TYPES, MAX_COLUMNS, PLACES, isDay, newBlockId, parseRef, type BlockType, type HomeBlock, type HomeColumn, type Library, type Ref } from '@cabinet/core';
import { findCanvas } from './canvases.ts';
import { checkFilters, checkPicture, findKind, type ToolContext } from './fields.ts';

interface BlockProps {
  title?: string | null;
  src?: string | null;
  height?: number | null;
  y?: number | null;
  items?: string[] | null;
  item?: string | null;
  kind?: string | null;
  view?: 'cards' | 'list' | null;
  where?: Record<string, string> | null;
  limit?: number | null;
  canvas?: string | null;
  text?: string | null;
}

/** What each block takes, and what it can't do without (see `HomeBlock` in packages/core/src/layout.ts). */
const BLOCKS: Record<BlockType, { needs?: keyof BlockProps; takes: Array<keyof BlockProps> }> = {
  photo: { needs: 'src', takes: ['src', 'height', 'y'] },
  today: { takes: [] },
  pages: { needs: 'items', takes: ['items', 'title'] },
  kind: { needs: 'kind', takes: ['kind', 'title', 'view', 'where', 'limit'] },
  tasks: { takes: ['title', 'limit'] },
  found: { takes: [] },
  progress: { takes: ['item'] },
  inbox: { takes: ['title', 'limit'] },
  calendar: { takes: [] },
  canvas: { needs: 'canvas', takes: ['canvas', 'height'] },
  text: { needs: 'text', takes: ['text'] },
  past: { takes: [] },
};

/** A ref as agents read it: items by their slug. */
function nameRef(lib: Library, ref: Ref): string {
  const r = parseRef(ref);
  const item = r?.type === 'item' ? lib.index.getSummary(r.value) : undefined;
  return item && lib.resolveLink(item.slug) === item.id ? `item:${item.slug}` : ref;
}

/** A ref as an agent gives it, checked and made into the one Cabinet keeps. */
function toRef(ctx: ToolContext, given: string): Ref {
  const lib = ctx.lib();
  const ref = given.trim();
  const r = parseRef(ref);
  switch (r?.type) {
    case undefined:
      try {
        return `item:${ctx.resolve(ref).id}`;
      } catch {
        throw new Error(`“${given}” doesn't name anything in Cabinet. Give item:<slug>, kind:<id>, canvas:<slug>, day:<YYYY-MM-DD>, folder:<path>, search:<query>, or one of ${PLACES.join(', ')}.`);
      }
    case 'item':
      return `item:${ctx.resolve(r.value).id}`;
    case 'kind':
      return `kind:${findKind(lib, r.value).id}`;
    case 'canvas':
      return `canvas:${findCanvas(lib, r.value)}`;
    case 'day':
      if (!isDay(r.value)) throw new Error(`“${r.value}” isn't a day. Give day:YYYY-MM-DD.`);
      return ref;
    case 'folder': {
      const folders = lib.noteFolders();
      const folder = folders.find((f) => f === r.value) ?? folders.find((f) => f.toLowerCase() === r.value.replace(/^\/+|\/+$/g, '').toLowerCase());
      if (!folder) throw new Error(`There is no folder called “${r.value}”. Folders: ${folders.join(', ') || 'none yet'}.`);
      return `folder:${folder}`;
    }
    default:
      return ref;
  }
}

function describeHome(lib: Library) {
  const { layout, hash } = lib.layoutDoc();
  return {
    hash,
    columns: layout.home.map((c, i) => ({
      column: i + 1,
      width: c.width,
      blocks: c.blocks.map((b) => ({ ...b, ...(b.items && { items: b.items.map((r) => nameRef(lib, r)) }), ...(b.item && { item: nameRef(lib, b.item) }) })),
    })),
    pins: layout.pins.map((r) => nameRef(lib, r)),
  };
}

/** The block with these properties put in, each checked. Null takes one off. */
function withProps(ctx: ToolContext, block: HomeBlock, set: BlockProps): HomeBlock {
  const lib = ctx.lib();
  const spec = BLOCKS[block.type as BlockType];
  if (!spec) throw new Error(`Cabinet doesn't know what a “${block.type}” block takes. It can be moved or removed.`);
  const out: Record<string, unknown> = { ...block };
  for (const [key, value] of Object.entries(set) as Array<[keyof BlockProps, BlockProps[keyof BlockProps]]>) {
    if (value === undefined) continue;
    if (!spec.takes.includes(key)) throw new Error(`A ${block.type} block has no ${key}. ${spec.takes.length ? `It takes ${spec.takes.join(', ')}.` : 'It takes nothing.'}`);
    if (value === null) delete out[key];
    else if (key === 'src') out.src = checkPicture(lib, set.src!);
    else if (key === 'kind') out.kind = findKind(lib, set.kind!).id;
    else if (key === 'canvas') out.canvas = findCanvas(lib, set.canvas!);
    else if (key === 'items') out.items = [...new Set(set.items!.map((r) => toRef(ctx, r)))];
    else if (key === 'item') out.item = `item:${ctx.resolve(set.item!.replace(/^item:/, '')).id}`;
    else out[key] = value;
  }
  // Last, because what it may say depends on the kind. What was asked of another kind says nothing about this one.
  if (set.where && out.kind) out.where = checkFilters(ctx, [findKind(lib, String(out.kind))], set.where);
  else if (out.kind !== block.kind) delete out.where;
  const missing = spec.needs && (out[spec.needs] === undefined || (Array.isArray(out[spec.needs]) ? !(out[spec.needs] as unknown[]).length : !String(out[spec.needs]).trim()));
  if (missing) throw new Error(`A ${block.type} block needs ${spec.needs}.`);
  return out as HomeBlock;
}

interface EditHome {
  op: 'add' | 'change' | 'move' | 'remove' | 'pin' | 'unpin';
  block?: string;
  type?: BlockType;
  set?: BlockProps;
  column?: number;
  position?: number;
  ref?: string;
  base_hash?: string;
}

function editPins(ctx: ToolContext, a: EditHome) {
  const lib = ctx.lib();
  const { pins } = lib.layoutDoc().layout;
  if (!a.ref?.trim()) throw new Error(`Say in ref what to ${a.op}.`);
  // What was deleted can still be unpinned, by the ref get_home gives.
  const ref = a.op === 'unpin' && pins.includes(a.ref.trim()) ? a.ref.trim() : toRef(ctx, a.ref);
  if (a.op === 'unpin' && !pins.includes(ref)) throw new Error(`“${a.ref}” isn't pinned. Pinned: ${pins.map((r) => nameRef(lib, r)).join(', ') || 'nothing'}.`);
  const next = pins.filter((p) => p !== ref);
  if (a.op === 'pin') next.splice(a.position === undefined ? next.length : a.position - 1, 0, ref);
  lib.saveLayout({ pins: next }, ctx.author, a.base_hash, `${a.op} ${nameRef(lib, ref)}`);
  return describeHome(lib);
}

/** Where a block goes: a column there is, or a new one on the right. */
function columnAt(home: HomeColumn[], n: number): HomeColumn {
  if (home[n - 1]) return home[n - 1];
  if (n !== home.length + 1 || n > MAX_COLUMNS) throw new Error(`There is no column ${n}. Home has ${home.length}${home.length < MAX_COLUMNS ? `; ${home.length + 1} makes a new one on the right` : ', and can’t have more'}.`);
  home.push({ width: 1, blocks: [] });
  return home[n - 1];
}

function editHome(ctx: ToolContext, a: EditHome) {
  if (a.op === 'pin' || a.op === 'unpin') return editPins(ctx, a);
  const lib = ctx.lib();
  const home = structuredClone(lib.layoutDoc().layout.home);
  const save = (note: string) => {
    // A column nobody put anything in is only a gap.
    const full = home.filter((c) => c.blocks.length);
    lib.saveLayout({ home: full.length ? full : home.slice(0, 1) }, ctx.author, a.base_hash, note);
    return describeHome(lib);
  };
  const put = (block: HomeBlock, column: HomeColumn) => column.blocks.splice(a.position === undefined ? column.blocks.length : a.position - 1, 0, block);

  if (a.op === 'add') {
    if (!a.type) throw new Error(`Say in type what to add: ${BLOCK_TYPES.join(', ')}.`);
    const block = withProps(ctx, { id: newBlockId(a.type, home), type: a.type }, a.set ?? {});
    put(block, columnAt(home, a.column ?? 1));
    return { added: block.id, ...save(`add a ${a.type} block to Home`) };
  }

  const from = home.find((c) => c.blocks.some((b) => b.id === a.block));
  const at = from ? from.blocks.findIndex((b) => b.id === a.block) : -1;
  if (!from) throw new Error(`${a.block ? `There is no block “${a.block}” on Home.` : 'Say which block, by its id.'} Blocks: ${home.flatMap((c) => c.blocks.map((b) => b.id)).join(', ')}.`);
  const block = from.blocks[at];
  switch (a.op) {
    case 'change':
      if (!a.set || !Object.keys(a.set).length) throw new Error('Say in set what to change.');
      from.blocks[at] = withProps(ctx, block, a.set);
      return save(`change the ${block.id} block on Home`);
    case 'move':
      if (a.column === undefined && a.position === undefined) throw new Error('Say where it goes: column, position or both.');
      from.blocks.splice(at, 1);
      put(block, a.column === undefined ? from : columnAt(home, a.column));
      return save(`move the ${block.id} block on Home`);
    case 'remove':
      from.blocks.splice(at, 1);
      return save(`remove the ${block.id} block from Home`);
  }
}

export function registerHomeTools(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    'get_home',
    {
      title: 'Read Home',
      description: "How the owner's Home page is arranged: its columns from left to right, the blocks in each from top to bottom, and what is pinned in the sidebar. Block ids are what edit_home takes.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async () => ctx.json(describeHome(ctx.lib()))),
  );

  server.registerTool(
    'edit_home',
    {
      title: 'Arrange Home and the pins',
      description: `Change one thing on the owner's Home page or in their sidebar, when they ask ("put my classes on the left of Home" is op add, type kind, set {"kind":"class"}, column 1). Call get_home first. Returns Home as it is after.
Blocks: photo (src: a print:<name>, a web address or an attachment; height, y 0-100 for which part shows), today (the date and the daily note), pages (items: a list of refs; title), kind (kind, and optionally title, view, where such as {"stage":"Active"}, limit), tasks (what is on deck; title, limit), found, progress (item), inbox (what just came in; title, limit), calendar, canvas (canvas, height), text (text: Markdown), past (something saved a while ago).
A ref is item:<slug>, kind:<id>, canvas:<slug>, day:<date>, folder:<path>, search:<query> or a place: ${PLACES.join(', ')}.`,
      inputSchema: {
        op: z.enum(['add', 'change', 'move', 'remove', 'pin', 'unpin']),
        block: z.string().optional().describe('For change, move and remove: the id of the block'),
        type: z.enum(BLOCK_TYPES).optional().describe('For add'),
        set: z
          .strictObject({
            title: z.string().max(80).nullable(),
            src: z.string().nullable(),
            height: z.number().min(60).max(900).nullable(),
            y: z.number().min(0).max(100).nullable(),
            items: z.array(z.string()).max(60).nullable(),
            item: z.string().nullable(),
            kind: z.string().nullable(),
            view: z.enum(['cards', 'list']).nullable(),
            where: z.record(z.string(), z.string()).nullable(),
            limit: z.number().int().min(1).max(50).nullable(),
            canvas: z.string().nullable(),
            text: z.string().max(5000).nullable(),
          })
          .partial()
          .optional()
          .describe('For add and change. null takes a property off'),
        column: z.number().int().min(1).max(MAX_COLUMNS).optional().describe('1 is the left one (and where add puts it when left out). One more than there are makes a new one'),
        position: z.number().int().min(1).optional().describe('Place in the column or among the pins, 1 at the top. The end when left out'),
        ref: z.string().optional().describe('For pin and unpin'),
        base_hash: z.string().optional().describe('`hash` from get_home: refuses the change if Home changed since'),
      },
    },
    ctx.guard(async (a: EditHome) => ctx.json(editHome(ctx, a))),
  );
}
