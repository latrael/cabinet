# Library storage format

The library is separate from the app checkout. By default it is `~/Cabinet`; choose another folder with `cabinet path` or `--library`. A new library is empty unless initialized with `--sample`.

Markdown with YAML frontmatter and attachments are the source of truth. The app can rebuild its search index from these files. Obsidian can read the format, but Cabinet does not require Obsidian or its plugins.

## Folder layout

```text
Cabinet/
  AGENTS.md
  profile.md
  notes/<slug>.md
  notes/<folder>/<slug>.md
  sources/<slug>.md
  canvases/<slug>.canvas
  attachments/YYYY/MM/<id>-<filename>.<ext>
  .cabinet/
    config.json
    secrets.json
    index.sqlite
    state.sqlite
    cache/
    thumbs/
    tmp/
    trash/
  .gitignore
  .git/
```

Note folders are ordinary directories under `notes/`, nested as deep as you like. Making, renaming or deleting one in Finder or another editor does the same as doing it in Cabinet. Folder names differ by more than case, slugs are unique across the whole library, and a note's folder is only its place on disk: it is not in the frontmatter. Notes in `notes/Templates/` are offered when you start a new note; `{{title}}`, `{{date}}` and `{{time}}` are filled in.

Notes and sources contain indexed Markdown items (`projects/` and `collections/` from older libraries are still read). `profile.md` is the owner's "how I work" page served to agents by `get_profile`; it is not an item. `canvases/` holds [JSON Canvas](#canvases) files, which are not indexed as items. Other non-hidden Markdown files can also be indexed; `AGENTS.md` is agent guidance rather than a library item. Attachment paths use forward slashes relative to the library root. Binary files are kept as files rather than embedded into Markdown.

## Frontmatter

```yaml
---
id: 01JDX3KRVN7YBJK8F0QGWCM6AE
type: article
title: Paper lamps and evening light
created: 2026-11-14T18:00:00Z
updated: 2026-11-14T18:00:00Z
status: inbox
why: Lighting ideas for [[reading-corner]]
tags:
  - interiors
  - warm-light
collections:
  - Reading corner
source:
  url: https://example.org/paper-lamps
  author: Example Writer
  site: Example Journal
captured_via: web
extraction: ok
---

My own notes stay here.

## Content
Extracted article text goes here.
```

| Field | Meaning |
| --- | --- |
| `id` | ULID identity; preserved through app renames. Do not change it. |
| `type` | `note`, `article`, `link`, `quote`, `text`, `video`, `image`, `pdf`, `audio`, `project`, `collection` (legacy) |
| `title` | Display name; files have a separate slug derived from their filename |
| `created`, `updated` | ISO timestamps; app updates preserve `created` |
| `status` | `inbox`, `library` or `archived`; app-created captures default to inbox |
| `why` | Context for saving the item; may contain `[[links]]` |
| `tags`, `collections` | Membership arrays; tags are normalized by the app |
| `aliases` | Alternative names for link resolution |
| `source` | Optional `url`, `author`, `site`, `published` |
| `summary` | Two or three sentences Cabinet wrote (or you edited) |
| `category` | Cabinet's guess: `idea`, `link`, `video`, `reference`, `quote` or `thought` |
| `captured_via` | Provenance such as `web`, `device` (iPhone Shortcuts, Mac app), `email`, `telegram`, `nabilcode`, `cli` or `mcp:<agent>` |
| `attachment`, `cover` | Relative attachment paths; a cover can also originate as a remote URL cached for display |
| `extraction` | `pending`, `ok`, `failed` or `manual` |

Unknown frontmatter keys are retained. Saving through the app canonicalizes YAML formatting/key order; YAML comments are not preserved as metadata. Files imported without complete frontmatter may be readable/indexable, but use the app or follow the generated `AGENTS.md` to create stable identities and timestamps.

## Bodies and links

A source's own notes precede its `## Content` section. Extracted PDF text and voice transcripts also use `## Content`. Images/audio embed their original attachment using `![[attachments/...]]`; a failed extraction keeps the saved item and attachment. Manually supplied content uses `extraction: manual`.

| Written as | Shows |
| --- | --- |
| `[[slug]]`, `[[slug\|label]]`, `[[slug#Heading]]` | A link to an item, by filename, title or alias |
| `[[Econ 101/Week 1/]]` | A link to a note folder (it ends in `/`) |
| `![[attachments/2026/12/graph.png\|300]]` | A picture, 300 pixels wide. PDFs, audio and video files embed the same way |
| `![[slug]]`, `![[slug#Heading]]` | Another note, or one section of it, in place |
| `![](https://youtu.be/…)` | A video or picture from the web |
| `$x^2$`, `$$…$$` | LaTeX maths |
| `> [!note] Title` | A callout (`note`, `tip`, `warning`, `question`, `example` and others) |
| `==text==` | Highlighted text |

Markdown code is excluded from wikilink parsing. The resolver considers filenames, titles and aliases, and the index records backlinks and unresolved links. Prefer unique slugs; ambiguous duplicate titles are not a namespace system.

App renames preserve IDs and rewrite references to old names, folder links included. Renaming files in another editor does not run the app's reference-rewrite operation. External file edits are watched, reindexed and sent to the browser over SSE.

Videos can include:

```markdown
## Timestamps
- [04:12](https://youtu.be/VIDEO_ID?t=252) A useful detail about placement
```

## Projects

A project is a Markdown item under `projects/`. Its frontmatter can include `kind` (`hobby`, `learning`, `writing`, `build`), `intent`, `project_status` (`active`, `paused`, `done`) and `view` (`cards`, `list`).

```markdown
## Material
### Lighting
- [[paper-lamps]]: I want this low, warm light
- [[lamp-photo]]
### To buy
- [[floor-lamp]]: Check the dimensions

## Notes
Keep the floor clear.

## Questions
- Would a wall light work better?

## Checklist
- [ ] Measure the corner
```

Material entries reference existing items; the content is not duplicated. The text after `:` is per-project context, separate from an item's general `why`. Sections and list order are stored in this body. Collections use frontmatter membership plus optional collection description items; they do not contain copied source files.

## Canvases

Each canvas is a [JSON Canvas 1.0](https://jsoncanvas.org) file, `canvases/<slug>.canvas`, so it also opens in Obsidian and Knovum. The slug comes from the canvas name; renaming moves the file. A library with no canvases gets one called "Main" the first time the app lists them. The sample library (`--sample`) comes with a "Main" canvas laid out from its own items.

```json
{
  "nodes": [
    { "id": "n1", "type": "file", "file": "sources/japanese-listening-rooms.md", "x": 700, "y": 150, "width": 262, "height": 140 },
    { "id": "n2", "type": "text", "text": "Quiet, or just calm?", "x": 84, "y": 62, "width": 420, "height": 60, "cabinetStyle": "plain" },
    { "id": "n3", "type": "group", "label": "Lighting", "x": 60, "y": 156, "width": 530, "height": 306 }
  ],
  "edges": [
    { "id": "e1", "fromNode": "n1", "fromSide": "left", "toNode": "n2", "toSide": "right", "toEnd": "arrow", "label": "Supports" }
  ],
  "cabinetName": "Listening room"
}
```

| Cabinet thing | JSON Canvas |
| --- | --- |
| Library item | `file` node; `file` is the path of the item's `.md` file. Item data (title, cover, why) is never copied into the canvas. |
| Text card / free text | `text` node; free text adds `cabinetStyle: "plain"` |
| Group | `group` node with `label` |
| Unsaved URL | `link` node |
| Arrow | edge with `fromNode`, `toNode`, sides, ends, `color` and `label` |

`cabinetStyle` and the top-level `cabinetName` (the display name; without it the name comes from the file name) are Cabinet extensions that other tools ignore. Free text is a normal `text` node with `cabinetStyle: "plain"`, so other tools show it as an ordinary text card. Colours are JSON Canvas presets (`"1"` red to `"6"` purple), which Cabinet draws in its own tones for light and dark themes, or a hex colour, which is shown as given.

**Round-trip guarantee.** Properties Cabinet does not know, on the document, nodes and edges, are kept exactly when Cabinet saves. Nodes of a type other than `text`, `file`, `link` or `group` (from another tool) are kept as they are too; only their `id`, position and size are checked. Pan and zoom are kept in the browser, not in the file, so moving around never creates a commit.

Cabinet writes canvases with two-space indentation, a fixed key order and a trailing newline so git diffs stay small. Nodes stay in their array order (the drawing order). A save is refused, and nothing is written, when the JSON is malformed, a `file` path is absolute or contains `..`, ids repeat, the file would exceed 2 MB or it has more than 5,000 nodes. Edges whose nodes do not exist are dropped.

Renaming an item in the app rewrites `file` paths, and `[[links]]` in text cards that name the item, in every canvas. Deleting an item leaves its node, which the app shows as a missing item. Canvas files edited in another editor are picked up by the watcher and pushed to the browser. Saves use the same base hash and `409` conflict model as items (see below); the HTTP routes are under `/api/canvases`. If a canvas changes on disk while the open page has unsaved edits, the page asks whether to keep its version, use the one on disk, or save its version as a copy.

Agents should use the MCP tools `list_canvases`, `get_canvas`, `add_to_canvas`, `remove_from_canvas` and `delete_canvas` (see [Agents & MCP](AGENTS-MCP.md#canvases)), which write through the same store, conflict check and git attribution as the app. Scripts can read canvas files freely; anything that writes them by hand must keep ids, node order and unknown properties. The generated `AGENTS.md` says so.

## Index, app state and secrets

| Path | Purpose | Rebuildable? | Git / content ZIP |
| --- | --- | --- | --- |
| `.cabinet/config.json` | Library/provider/model/git/network settings and paired chat IDs | Keep it | Committed / included |
| `.cabinet/index.sqlite*` | Item records, links, tags and full-text search | Yes, from library files | Ignored / excluded |
| `.cabinet/cache/` | Embedding cache/vector store and cached media | Recomputable/refetchable, sometimes needs models/network | Ignored / excluded |
| `.cabinet/thumbs/` | Generated thumbnails | Yes | Ignored / excluded |
| `.cabinet/state.sqlite*` | Chat history, suggestions, digests, opens and Telegram deduplication state | **No**, not byte-for-byte recoverable from Markdown | Ignored / excluded |
| `.cabinet/secrets.json` | API keys, bot token, pairing code, passphrase hash, session secret and hashed agent and device tokens | **No**, configure again if lost | Ignored / excluded |
| `.git/` | Local library history | Keep if you need history | Included in ZIP only with `--git` |

The generated `.gitignore` also excludes temporary/trash directories. The current ZIP exporter includes ordinary files outside its explicit cache/state/secrets exclusions, including trash if present; review what you keep in the library before sharing an export.

Losing the index does not lose content. Losing `state.sqlite` does lose unsaved chat/state, even though saved notes remain. Losing secrets invalidates access/configured integrations. A content ZIP is not a complete machine backup. For a full backup, stop Cabinet and copy the whole library including hidden files. See [Setup](SETUP.md#backups-restore-and-updates).

## Git and concurrent edits

The library has its own Git repository, independent of the app repo. Changes are debounced (30 seconds by default) into commits authored as `you`, `telegram`, `agent:<name>` or the relevant background agent. Push is disabled by default. A remote is optional and must be configured separately.

Web/API saves carry a base hash of the file bytes. A changed file returns HTTP 409 with the current version; the UI offers keep mine, take disk or save a copy. Writers with plain file access should read before writing and preserve IDs. The Notes page saves as you type. Until the server has an edit, the browser keeps it (`localStorage`, `cabinet.draft.*`) and sends it when the server answers again.

Cabinet commits the current version of a note or folder before it deletes it. With git history off, deleted notes go to `.cabinet/trash/`. Files changed while Cabinet was closed are committed when it starts.

Atomic file replacement and conflict checks are not a multi-user transaction system; run one web server per library.

## Export and restore

ZIP exports include library files (canvases too), attachments and config, excluding generated caches/index, app state and secrets. History is optional. Restore validates paths/manifest, moves the current folder to a sibling `Cabinet.backup-<timestamp>`, extracts files, preserves existing destination secrets and rebuilds the index. A fresh destination cannot recover secrets from an export.

The parent directory must be writable and on the same filesystem for the rename. Docker therefore mounts the parent at `/data`, with the library at `/data/Cabinet`; binding the library itself as a mount point prevents this rename.
