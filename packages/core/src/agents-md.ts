export function agentsMd(): string {
  return `# AGENTS.md — how this Cabinet library works

This folder is a **Cabinet** library: the owner's personal collection of ideas, notes and saved sources,
stored as plain Markdown files with YAML frontmatter. Cabinet (the app) indexes these files;
the files are the source of truth. If you are an AI agent with file access, read this first.
If you can, prefer the Cabinet MCP server (\`cabinet mcp\`), which keeps the index and git history tidy.

## Folders

| Folder | Contains |
| --- | --- |
| \`notes/\` | The owner's own notes (\`type: note\`), in folders they make, such as \`notes/Econ 101/Week 1/\`. Notes in \`notes/Templates/\` are templates. |
| \`sources/\` | Saved things: \`article\`, \`link\`, \`quote\`, \`text\`, \`video\`, \`image\`, \`pdf\`, \`audio\`. |
| \`profile.md\` | "How I work": the owner's short profile. Agents read it with \`get_profile\` and may only *suggest* edits with \`suggest_profile_edit\`; never edit it directly. |
| \`projects/\`, \`collections/\` | Legacy folders from older versions (\`type: project\`, \`type: collection\`). Not used for new items. |
| \`canvases/\` | Canvases as JSON Canvas files (\`<slug>.canvas\`, https://jsoncanvas.org). A library item is a \`file\` node whose \`file\` is the item's \`.md\` path. Read them with the MCP tools \`list_canvases\` and \`get_canvas\`, and change them with \`add_to_canvas\` and \`remove_from_canvas\` (see below) rather than editing the files. If you must edit one by hand, keep ids, node order and unknown properties. \`cabinetName\`, \`cabinetStyle\` and \`cabinetLinkNotes\` are Cabinet's. When a canvas has \`cabinetLinkNotes: true\`, Cabinet writes its arrows between notes as \`[[links]]\` into a \`## Canvas links\` section of each note and rewrites that section whenever the canvas changes: don't edit it by hand; draw or remove the arrow instead. |
| \`attachments/YYYY/MM/\` | Binary files (images, PDFs, audio). |
| \`.cabinet/\` | App config. \`index.sqlite\`, \`cache/\`, \`thumbs/\`, \`secrets.json\` are generated/private — never edit them. |

## Frontmatter

\`\`\`yaml
id: 01JD...          # ULID, never change it (survives renames)
type: article        # note | article | link | quote | text | video | image | pdf | audio | project | collection
title: Japanese listening rooms
status: inbox        # inbox (new, shown on Today) | library (kept) | archived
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
\`\`\`

Cabinet fills in \`title\`, \`summary\`, \`tags\` and \`category\` by itself after a capture; each change is a git commit authored \`cabinet\`.

## Body

- Sources: the owner's notes first, then \`## Content\` with extracted text. Videos may have \`## Timestamps\` with lines like
  \`- [04:12](https://youtu.be/ID?t=252) what happens here\`.
- Links: \`[[slug]]\`, \`[[slug|label]]\`, embeds \`![[attachments/2026/11/x.jpg]]\`. Slugs are file names without \`.md\` and are unique across folders.
  \`![[slug]]\` shows another note in place, and \`[[Econ 101/Week 1/]]\` (with the slash at the end) links to a folder of notes.
- Notes can have equations: \`$MR = MC$\` in a line, \`$$ ... $$\` on their own lines.
- \`## Related\` lists connections: \`- [[slug]]: why they connect\`. Cabinet adds up to three itself for new items.

## Rules for agents

1. Never change \`id\` or \`created\`. Update \`updated\` when you edit.
2. Don't overwrite the owner's notes. Append, or propose changes.
3. This is the owner's library, not an agent memory store. Capture or write notes only when the owner asks. To change how the owner wants to be worked with, call \`suggest_profile_edit\`; the owner accepts or dismisses it.
4. Canvases: \`list_canvases\` shows each canvas with its card and arrow counts; \`get_canvas\` returns its cards (with the item each one shows), groups and labelled arrows in plain JSON. \`add_to_canvas\` places library items or text cards in a free spot (next to the card they connect to) and can join them to existing cards with a labelled arrow such as "Supports" or "Derives from". It never moves or removes what is already there, and an item already on the canvas is not added twice. \`remove_from_canvas\` takes cards, group frames and arrows off; the library items stay.
5. Delete only what the owner asks you to delete, with \`delete_item\` or \`delete_canvas\` rather than by removing files. Both need the \`hash\` you read and commit the last version to git first.
6. Every change is auto-committed to git with its author, so the owner can review and revert.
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
