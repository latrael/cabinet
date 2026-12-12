export function agentsMd(): string {
  return `# AGENTS.md — how this Cabinet library works

This folder is a **Cabinet** library: a personal collection of notes, saved sources and projects,
stored as plain Markdown files with YAML frontmatter. Cabinet (the app) indexes these files;
the files are the source of truth. If you are an AI agent with file access, read this first.
If you can, prefer the Cabinet MCP server (\`cabinet mcp\`), which keeps the index and git history tidy.

## Folders

| Folder | Contains |
| --- | --- |
| \`notes/\` | The owner's own thinking (\`type: note\`). |
| \`sources/\` | Saved things: \`article\`, \`link\`, \`quote\`, \`text\`, \`video\`, \`image\`, \`pdf\`, \`audio\`. |
| \`projects/\` | Hobby projects (\`type: project\`). |
| \`collections/\` | Optional description/cover for a collection (\`type: collection\`). |
| \`memories/\` | Short atomic facts and memory proposals written by agents (\`type: memory\`). |
| \`canvases/\` | Canvases as JSON Canvas files (\`<slug>.canvas\`, https://jsoncanvas.org). A library item is a \`file\` node whose \`file\` is the item's \`.md\` path. Read them with the MCP tools \`list_canvases\` and \`get_canvas\`, and change them with \`add_to_canvas\` (see below) rather than editing the files. If you must edit one by hand, keep ids, node order and unknown properties. \`cabinetName\`, \`cabinetStyle\` and \`cabinetLinkNotes\` are Cabinet's. When a canvas has \`cabinetLinkNotes: true\`, Cabinet writes its arrows between notes as \`[[links]]\` into a \`## Canvas links\` section of each note and rewrites that section whenever the canvas changes: don't edit it by hand; draw or remove the arrow instead. |
| \`attachments/YYYY/MM/\` | Binary files (images, PDFs, audio). |
| \`.cabinet/\` | App config. \`index.sqlite\`, \`cache/\`, \`thumbs/\`, \`secrets.json\` are generated/private — never edit them. |

## Frontmatter

\`\`\`yaml
id: 01JD...          # ULID, never change it (survives renames)
type: article        # note | article | link | quote | text | video | image | pdf | audio | project | collection | memory
title: Japanese listening rooms
status: inbox        # inbox | library | archived
created: 2026-11-14T10:00:00Z
updated: 2026-11-14T10:00:00Z
why: The low warm light is what I want for [[reading-corner]]   # optional, the owner's reason for saving
tags: [audio, interiors]
collections: [Listening rooms]
source: { url: https://..., author: ..., site: ..., published: ... }
captured_via: web     # web | telegram | mcp:<agent> | cli
attachment: attachments/2026/11/abc-photo.jpg
cover: attachments/2026/11/abc-cover.jpg
extraction: ok        # ok | failed | manual
\`\`\`

Projects add \`kind\` (hobby | learning | writing | build), \`intent\`, \`project_status\` (active | paused | done) and \`view\` (cards | list | board | graph).
The optional \`board\` mapping stores display positions as \`[x, y]\` pairs. Its \`cards\` are keyed by material target, \`piles\` by section name, and \`stickies\` by note ID. Leave these layout fields alone when adding material.
Memories add \`agent\` (who remembered it) and a \`memory\` proposal block (\`lifecycle: proposed | active | rejected\`, \`proposed_by\`, \`proposed_at\`, optional \`thread_id\`, \`project_ids\`, \`sources\`, and \`decided_by\`/\`decided_at\` once reviewed).

## Body

- Sources: the owner's notes first, then \`## Content\` with extracted text. Videos may have \`## Timestamps\` with lines like
  \`- [04:12](https://youtu.be/ID?t=252) what happens here\`.
- Links: \`[[slug]]\`, \`[[slug|label]]\`, embeds \`![[attachments/2026/11/x.jpg]]\`. Slugs are file names without \`.md\`.
- \`## Related\` lists manual connections: \`- [[slug]]: optional note\`.
- Projects keep their material under \`## Material\`. Each \`### Heading\` is a section the owner named; each line is
  \`- [[slug]]: why this matters to this project\`. Then \`## Notes\`, \`## Questions\` and \`## Checklist\` (\`- [ ] task\`).
  Never copy an item's content into a project — reference it.
- Project board notes live under \`## Board notes\` as \`- [note-id] Text\` entries. Indent continuation lines by two spaces.

## Rules for agents

1. Never change \`id\` or \`created\`. Update \`updated\` when you edit.
2. Don't overwrite the owner's notes. Append, or propose changes.
3. Prefer the MCP \`remember\` tool to propose new atomic facts; it writes \`memories/<slug>.md\` with \`status: inbox\` and \`memory.lifecycle: proposed\` so the owner can approve it before \`recall\` or \`get_context\` surfaces it.
4. Keep general or owner-level facts unscoped (omit \`project\` on \`remember\`). For project-scoped facts, call \`list_projects\` (or \`search\`) first to find an existing project slug; only call \`create_project\` when the work genuinely belongs to an ongoing project or repo that does not exist yet, then pass its returned \`slug\` to \`remember(project: ...)\`.
5. Canvases: \`list_canvases\` shows each canvas with its card and arrow counts; \`get_canvas\` returns its cards (with the item each one shows), groups and labelled arrows in plain JSON. \`add_to_canvas\` places library items or text cards in a free spot (next to the card they connect to) and can join them to existing cards with a labelled arrow such as "Supports" or "Derives from". It never moves or removes what is already there, and an item already on the canvas is not added twice.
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
