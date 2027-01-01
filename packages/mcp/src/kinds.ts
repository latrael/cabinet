// MCP tools for kinds: list_kinds and edit_kind.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { COLORS, FIELD_TYPES, KIND_VIEWS, cleanFolderPath, toKey, type Color, type FieldOption, type FieldType, type Kind, type KindField, type KindView, type Library } from '@cabinet/core';
import { fieldIn, findKind, nameFields, sameWords, type ToolContext } from './fields.ts';

/** The icons the app can draw for a kind, as in `KIND_ICONS` in apps/web/src/lib/icons.ts. */
export const ICONS = [
  ...['box', 'lightbulb', 'graduation-cap', 'book-open', 'user-round', 'users-round', 'file-text', 'calendar-check', 'rocket', 'target', 'flag', 'star', 'heart', 'sparkles', 'zap', 'brain'],
  ...['message-circle', 'quote', 'pen-line', 'newspaper', 'library', 'link', 'globe', 'languages', 'flask-conical', 'atom', 'code', 'wrench', 'hammer', 'briefcase-business', 'building-2'],
  ...['landmark', 'scale', 'banknote', 'wallet', 'shopping-bag', 'shirt', 'gift', 'gem', 'home', 'map', 'map-pin', 'compass', 'plane', 'mountain', 'backpack', 'utensils', 'chef-hat', 'coffee'],
  ...['dumbbell', 'trophy', 'stethoscope', 'sprout', 'leaf', 'flower-2', 'paw-print', 'palette', 'brush', 'camera', 'image', 'film', 'clapperboard', 'music', 'headphones', 'mic', 'gamepad-2'],
  ...['folder', 'circle'],
];

/** A kind as agents read it. */
function describeKind(k: Kind, count?: number) {
  return {
    id: k.id,
    name: k.name,
    plural: k.plural,
    ...(count !== undefined && { items: count }),
    color: k.color,
    icon: k.icon,
    ...(k.view && { view: k.view }),
    ...(k.groupBy && { group_by: k.groupBy }),
    ...(k.covers && { covers: true }),
    ...(k.folder && { folder: k.folder }),
    ...(k.types && { default_for_types: k.types }),
    fields: k.fields.map((f) => ({ id: f.id, label: f.label, type: f.type, ...(f.options && { options: f.options.map((o) => o.name) }), ...(f.kind && { kind: f.kind }) })),
  };
}

interface FieldEdit {
  id?: string;
  label?: string;
  type?: FieldType;
  options?: Array<string | FieldOption>;
  remove_options?: string[];
  kind?: string;
}

interface KindEdit {
  kind?: string;
  name?: string;
  plural?: string;
  icon?: string;
  color?: Color;
  view?: KindView;
  group_by?: string;
  covers?: boolean;
  folder?: string;
  fields?: FieldEdit[];
  remove_fields?: string[];
  base_hash?: string;
}

/** `given` put into `old`: after what is there, or in its own order when it names everything there is. */
function merge<T, G>(old: T[], given: G[], same: (a: T, b: G) => boolean, put: (was: T | undefined, now: G) => T): T[] {
  const was = (g: G) => old.find((o) => same(o, g));
  if (old.every((o) => given.some((g) => same(o, g)))) return given.map((g) => put(was(g), g));
  return [...old.map((o) => given.filter((g) => same(o, g)).reduce<T>((x, g) => put(x, g), o)), ...given.filter((g) => !was(g)).map((g) => put(undefined, g))];
}

function editOptions(id: string, had: FieldOption[], edit: FieldEdit): FieldOption[] {
  const gone = edit.remove_options ?? [];
  for (const name of gone) if (!had.some((o) => sameWords(o.name, name))) throw new Error(`${id} has no option “${name}”. Options: ${had.map((o) => o.name).join(', ')}.`);
  const kept = had.filter((o) => !gone.some((name) => sameWords(o.name, name)));
  const given = (edit.options ?? []).map((o) => (typeof o === 'string' ? { name: o } : o));
  const options = given.length ? merge<FieldOption, FieldOption>(kept, given, (a, b) => sameWords(a.name, b.name), (was, now) => ({ ...was, ...now, name: was?.name ?? now.name })) : kept;
  if (!options.length) throw new Error(`${id} is a select field, so it needs options.`);
  // Colours tell options apart, so a new one gets one that is still free.
  const used = new Set(options.map((o) => o.color));
  return options.map((o) => {
    const color = o.color ?? COLORS.find((c) => !used.has(c)) ?? 'gray';
    used.add(color);
    return { ...o, color };
  });
}

function editField(lib: Library, was: KindField | undefined, edit: FieldEdit): KindField {
  const label = edit.label?.trim() || was?.label || edit.id!.replace(/_/g, ' ');
  const field: KindField = { id: was?.id ?? (edit.id || toKey(label)), label, type: edit.type ?? was?.type ?? (edit.options ? 'select' : edit.kind ? 'items' : 'text') };
  if (field.type === 'select') field.options = editOptions(field.id, was?.options ?? [], edit);
  else if (edit.options || edit.remove_options) throw new Error(`${field.id} is a ${field.type} field. Only select fields have options.`);
  if (field.type === 'items') {
    const of = edit.kind ? findKind(lib, edit.kind).id : was?.kind;
    if (of) field.kind = of;
  } else if (edit.kind) throw new Error(`${field.id} is a ${field.type} field. Only items fields can be limited to a kind.`);
  return field;
}

/** Add a kind or change one. What isn't mentioned stays as it is. */
function editKind(ctx: ToolContext, a: KindEdit) {
  const lib = ctx.lib();
  const kinds = lib.kinds();
  let old: Kind | undefined;
  try {
    if (a.kind !== undefined) old = findKind(lib, a.kind);
  } catch (e) {
    throw new Error(`${(e as Error).message} To add it, pass name instead of kind.`, { cause: e });
  }
  const name = a.name?.trim() || old?.name;
  if (!name) throw new Error('Say which kind to change (kind), or name a new one (name).');
  const taken = a.name && kinds.find((k) => k.id !== old?.id && [k.id, k.name, k.plural].some((n) => sameWords(n, name)));
  if (taken) throw new Error(`There already is a kind called “${taken.name}”. To change it, pass kind: "${taken.id}".`);
  if (a.icon && !ICONS.includes(a.icon)) throw new Error(`There is no icon called “${a.icon}”. Icons: ${ICONS.join(', ')}.`);

  const plural = a.plural?.trim() || old?.plural || `${name}s`;
  const next: Kind = { ...(old ?? { id: toKey(name), icon: 'circle', color: 'gray', view: 'cards', folder: cleanFolderPath(plural), fields: [] }), name, plural };
  if (a.icon) next.icon = a.icon;
  if (a.color) next.color = a.color;
  if (a.view) next.view = a.view;
  if (a.covers !== undefined) next.covers = a.covers;
  if (a.folder !== undefined) next.folder = cleanFolderPath(a.folder);

  const gone = (a.remove_fields ?? []).map((ref) => {
    const f = fieldIn(next, ref);
    if (!f) throw new Error(`${name} has no field “${ref}”. ${nameFields(next)}`);
    return f.id;
  });
  next.fields = next.fields.filter((f) => !gone.includes(f.id));
  for (const f of a.fields ?? []) if (!f.id?.trim() && !f.label?.trim()) throw new Error('Each field needs an id (one that exists) or a label (a new one).');
  if (a.fields?.length) next.fields = merge<KindField, FieldEdit>(next.fields, a.fields, (f, g) => (g.id ? f.id === g.id : sameWords(f.label, g.label!)), (was, now) => editField(lib, was, now));
  if (a.group_by !== undefined) {
    const f = fieldIn(next, a.group_by);
    if (f?.type !== 'select') throw new Error(`group_by has to be a select field of ${name}. ${nameFields(next)}`);
    next.groupBy = f.id;
  } else if (!old) next.groupBy = next.fields.find((f) => f.type === 'select')?.id;

  // Values of what is taken away stay in the notes. Say so, or nobody would know.
  const items = old ? lib.ofKind(old.id).items : [];
  const left = gone.map((id) => ({ n: items.filter((i) => i.fields?.[id] !== undefined).length, what: `a value for ${id}, which no longer shows` }));
  for (const f of next.fields) {
    for (const o of old?.fields.find((x) => x.id === f.id)?.options ?? []) {
      if (f.type === 'select' && !f.options!.some((x) => sameWords(x.name, o.name))) left.push({ n: items.filter((i) => i.fields?.[f.id] === o.name).length, what: `${f.id}: ${o.name}. Move them with set_fields` });
    }
  }
  const note = left.flatMap(({ n, what }) => (n ? [`${n} ${n === 1 ? 'item still has' : 'items still have'} ${what}.`] : [])).join(' ');

  const saved = lib.saveKinds(old ? kinds.map((k) => (k.id === old.id ? next : k)) : [...kinds, next], ctx.author, a.base_hash);
  return { [old ? 'changed' : 'added']: describeKind(saved.find((k) => k.id === next.id)!), hash: lib.kindsDoc().hash, ...(note && { note }) };
}

export function registerKindTools(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    'list_kinds',
    {
      title: 'Kinds and their fields',
      description:
        'The kinds the owner sorts things into (project, idea, class, reading, person, and any of their own), each with its fields, the options of select fields and how many items it has. Call it before you set a kind or a field, or filter by one.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    ctx.guard(async () => {
      const lib = ctx.lib();
      const { kinds, hash } = lib.kindsDoc();
      const counts = lib.kindCounts();
      return ctx.json({ hash, kinds: kinds.map((k) => describeKind(k, counts[k.id])) });
    }),
  );

  server.registerTool(
    'edit_kind',
    {
      title: 'Add or change a kind',
      description:
        'Change one of the owner\'s kinds or add one, when they ask ("give projects a Waiting stage", "I want a kind for recipes"). What you don\'t mention stays. This changes the kind and not the items of it: for those, use set_fields. Only the owner can delete a kind, in the app.',
      inputSchema: {
        kind: z.string().optional().describe('The kind to change. Leave it out to add one called `name`'),
        name: z.string().max(40).optional().describe('What one is called: "Recipe"'),
        plural: z.string().max(40).optional().describe('What many are called: "Recipes"'),
        icon: z.string().optional().describe('A Lucide icon name, such as chef-hat, rocket or music'),
        color: z.enum(COLORS).optional(),
        view: z.enum(KIND_VIEWS).optional().describe('How its page opens'),
        group_by: z.string().optional().describe('The select field a board has its columns by'),
        covers: z.boolean().optional().describe('Show a picture on each one'),
        folder: z.string().optional().describe('The note folder new ones go in'),
        fields: z
          .array(
            z.strictObject({
              id: z.string().optional().describe('A field that exists'),
              label: z.string().max(60).optional().describe('Its name. Enough for a new field'),
              type: z.enum(FIELD_TYPES).optional(),
              options: z
                .array(z.union([z.string().min(1).max(40), z.object({ name: z.string().min(1).max(40), color: z.enum(COLORS).optional() })]))
                .optional()
                .describe('For select: options to add or recolour. Name all of them to set their order'),
              remove_options: z.array(z.string()).optional(),
              kind: z.string().optional().describe('For items: only items of this kind'),
            }),
          )
          .optional()
          .describe('Fields to add or change'),
        remove_fields: z.array(z.string()).optional(),
        base_hash: z.string().optional().describe('`hash` from list_kinds: refuses the change if kinds changed since'),
      },
    },
    ctx.guard(async (a: KindEdit) => ctx.json(editKind(ctx, a))),
  );
}
