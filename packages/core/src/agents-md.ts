import { DEFAULT_KINDS, FIXED_KINDS, groupField } from './kinds.ts';

/** "project (stage: Active, Parked, Done), idea (…), person" */
const ownKinds = () =>
  DEFAULT_KINDS.filter((k) => !FIXED_KINDS.includes(k.id))
    .map((k) => {
      const group = groupField(k);
      return group ? `${k.id} (${group.id}: ${group.options!.map((o) => o.name).join(', ')})` : k.id;
    })
    .join('; ');

/**
 * AGENTS.md as older versions of Cabinet wrote it (sha1). A library that still has one of these gets the
 * current one when it is opened. From here on the library remembers what it was given, so this list is complete.
 */
export const PAST_AGENTS_MD: ReadonlySet<string> = new Set([
  'd4ebdd486be50404a626c9fed5f276e47a53bda0',
  'bc9ca03a260a3c2cad7080bdf4b9ff3bd7b3ddd0',
  'cb804d98ca58c7c23f088f5cfbb7a565ec2c5b16',
  '3abc9c6a088e9a8b792c775ddf603148276052c6',
  '41542d3218fc44a6d6643ca425a8f74825068c11',
  '7db73f5001a4a05311da709f48c7599120d82b15',
  '57379ec3430cecf60dfe7c8c1c30dd1d0788549e',
  'e8a52b2c270a02ef411abd740926bd67548d01b0',
  '60a9c022d455597ce11ea735b300dd077a56ef75',
  '092ae5edbc1a6a849550ca47749a2c9f5a05aaa0',
  '1d5a3141464444f04bd4a1337f2b89d0f62cbccc',
]);

export function agentsMd(): string {
  return `# AGENTS.md — how this Cabinet library works

This folder is a **Cabinet** library: the owner's home base. Their notes, projects, ideas, daily notes, tasks
and saved sources are plain Markdown files with YAML frontmatter. Cabinet (the app) indexes these files;
the files are the source of truth. If you are an AI agent with file access, read this first.
If you can, prefer the Cabinet MCP server (\`cabinet mcp\`), which keeps the index and git history tidy.

## Folders

| Folder | Contains |
| --- | --- |
| \`notes/\` | The owner's own notes (\`type: note\`), in folders they make, such as \`notes/Econ 101/Week 1/\`. Notes in \`notes/Templates/\` are templates. |
| \`notes/Daily/\` | One note per day, \`notes/Daily/2026-12-31.md\`. |
| \`sources/\` | Saved things: \`article\`, \`link\`, \`quote\`, \`text\`, \`video\`, \`image\`, \`pdf\`, \`audio\`. |
| \`profile.md\` | "How I work": the owner's short profile. Agents read it with \`get_profile\` and may only *suggest* edits with \`suggest_profile_edit\`; never edit it directly. |
| \`projects/\`, \`collections/\` | Legacy folders from older versions (\`type: project\`, \`type: collection\`). Not used for new items. |
| \`canvases/\` | Canvases as JSON Canvas files (\`<slug>.canvas\`, https://jsoncanvas.org). A library item is a \`file\` node whose \`file\` is the item's \`.md\` path. Read them with the MCP tools \`list_canvases\` and \`get_canvas\`, and change them with \`add_to_canvas\` and \`remove_from_canvas\` (see below) rather than editing the files. If you must edit one by hand, keep ids, node order and unknown properties. \`cabinetName\`, \`cabinetStyle\` and \`cabinetLinkNotes\` are Cabinet's. When a canvas has \`cabinetLinkNotes: true\`, Cabinet writes its arrows between notes as \`[[links]]\` into a \`## Canvas links\` section of each note and rewrites that section whenever the canvas changes: don't edit it by hand; draw or remove the arrow instead. |
| \`attachments/YYYY/MM/\` | Binary files (images, PDFs, audio). |
| \`.cabinet/\` | \`kinds.json\` (the kinds and their fields) and \`layout.json\` (Home and the pins), see below. \`index.sqlite\`, \`state.sqlite\`, \`cache/\`, \`thumbs/\`, \`secrets.json\` are generated or private: never edit them. |

## Frontmatter

\`\`\`yaml
id: 01JD...          # ULID, never change it (survives renames)
type: article        # note | article | link | quote | text | video | image | pdf | audio | project | collection
title: Japanese listening rooms
status: inbox        # inbox (new, not looked at yet) | library (kept) | archived
created: 2026-11-14T10:00:00Z
updated: 2026-11-14T10:00:00Z
why: The low warm light is what I want for [[reading-corner]]   # optional, the owner's reason for saving
tags: [audio, interiors]
summary: Two or three sentences Cabinet wrote about the item.   # optional
category: reference  # optional: idea | link | video | reference | quote | thought
source: { url: https://..., author: ..., site: ..., published: ... }
captured_via: web     # web | device | email | telegram | nabilcode | mcp:<agent> | cli
attachment: attachments/2026/11/abc-photo.jpg
cover: attachments/2026/11/abc-cover.jpg
extraction: ok        # ok | failed | manual
kind: project         # optional, what it is to the owner: an id from .cabinet/kinds.json
stage: Active         # the fields of that kind are keys of their own
next: Glue the last three ribs
people: ["[[mina-okafor]]"]
\`\`\`

Cabinet fills in \`title\`, \`summary\`, \`tags\` and \`category\` by itself after a capture; each change is a git commit authored \`cabinet\`.

## Kinds and fields

\`.cabinet/kinds.json\` lists the kinds the owner sorts things into, each with its fields. Without that file
Cabinet uses its own: ${ownKinds()}. An item without \`kind:\` gets the one for its type: an article is \`reading\`, a note is a \`note\`.
Each field is a frontmatter key of its own: \`select\` takes one of its options, spelled as in the file; \`date\` is \`2026-12-31\`;
\`progress\` is \`"3/15"\`; \`items\` is a list of \`"[[slug]]"\`; \`text\`, \`url\` and \`number\` are what they say.

## Days and tasks

- A daily note is \`notes/Daily/<date>.md\` with \`type: note\`, \`kind: day\` and the date in words as its title ("December 31, 2026"). Add at the end; never rewrite what is there.
- A task is a checkbox in any note: \`- [ ] Call the framer due:2026-12-31\`, or \`due:2026-12\` for some time that month. Done is \`- [x]\`. Cabinet gathers them from all notes except \`## Content\`.

## Home

\`.cabinet/layout.json\` holds \`pins\` (the sidebar) and \`home\`, columns of blocks. Both point at things by ref: \`item:<id>\`, \`kind:project\`, \`canvas:main\`,
\`day:2026-12-31\`, \`folder:Econ 101\`, \`search:stage:parked\`, or a place such as \`today\` or \`tasks\`. Change it only when the owner asks, with \`edit_home\` if you can.
By hand, keep the ids and everything you don't know.

## Body

- Sources: the owner's notes first, then \`## Content\` with extracted text. Videos may have \`## Timestamps\` with lines like
  \`- [04:12](https://youtu.be/ID?t=252) what happens here\`.
- Links: \`[[slug]]\`, \`[[slug|label]]\`, embeds \`![[attachments/2026/11/x.jpg]]\`. Slugs are file names without \`.md\` and are unique across folders.
  \`![[slug]]\` shows another note in place, and \`[[Econ 101/Week 1/]]\` (with the slash at the end) links to a folder of notes.
  In the app, typing \`@\` picks something to link and writes the same \`[[slug]]\`.
- Coloured blocks: a quote that starts with \`> [!green] Title\`. Colours: green, purple, gold, blue, orange, teal, pink, red, gray. Two in a row that start with \`> [!green|half] Title\` stand side by side.
- Notes can have equations: \`$MR = MC$\` in a line, \`$$ ... $$\` on their own lines.
- \`## Related\` lists connections: \`- [[slug]]: why they connect\`. Cabinet adds up to three itself for new items.

## Rules for agents

1. Never change \`id\` or \`created\`. Update \`updated\` when you edit.
2. Don't overwrite the owner's notes. Append, or propose changes.
3. This is the owner's library, not an agent memory store. Capture or write notes only when the owner asks. To change how the owner wants to be worked with, call \`suggest_profile_edit\`; the owner accepts or dismisses it.
4. Something you noticed by yourself goes in \`leave_find\`, where the owner keeps or dismisses it. Nothing personal or sensitive: no health, money or other people's business.
5. Canvases: \`list_canvases\` shows each canvas with its card and arrow counts; \`get_canvas\` returns its cards (with the item each one shows), groups and labelled arrows in plain JSON. \`add_to_canvas\` places library items or text cards in a free spot (next to the card they connect to) and can join them to existing cards with a labelled arrow such as "Supports" or "Derives from". It never moves or removes what is already there, and an item already on the canvas is not added twice. \`remove_from_canvas\` takes cards, group frames and arrows off; the library items stay.
6. Delete only what the owner asks you to delete, with \`delete_item\` or \`delete_canvas\` rather than by removing files. Both need the \`hash\` you read and commit the last version to git first.
7. Every change is auto-committed to git with its author, so the owner can review and revert.
`;
}

export function libraryGitignore(): string {
  return `# Cabinet generated / private files
.cabinet/index.sqlite*
.cabinet/state.sqlite*
.cabinet/cache/
.cabinet/thumbs/
.cabinet/secrets.json
.cabinet/tmp/
.cabinet/trash/
.DS_Store
.obsidian/workspace*.json
`;
}
