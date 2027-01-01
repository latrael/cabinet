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
  notes/Daily/<date>.md
  sources/<slug>.md
  canvases/<slug>.canvas
  attachments/YYYY/MM/<id>-<filename>.<ext>
  .cabinet/
    config.json
    kinds.json
    layout.json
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

`AGENTS.md` tells agents with file access how the library works. When Cabinet starts it replaces one from an older version with the current one. If you changed yours, it stays as it is.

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
| `attachment` | Path of the original file under `attachments/` |
| `cover` | A path under `attachments/`, a web address (cached for display), `print:<name>` for a print that comes with Cabinet, or `none` |
| `kind` | What it is to you: an id from [`kinds.json`](#kinds-and-fields). Without one, the kind for its `type`, or the daily note when its name is a day |
| `extraction` | `pending`, `ok`, `failed` or `manual` |

Unknown frontmatter keys are retained. Saving through the app canonicalizes YAML formatting/key order; YAML comments are not preserved as metadata. Files imported without complete frontmatter may be readable/indexable, but use the app or follow the generated `AGENTS.md` to create stable identities and timestamps.

Any other key can be a field of a kind, such as `stage` or `next`.

## Kinds and fields

A kind says what an item is to you: a project, an idea, a class, something to read, a person. Each has a colour, an icon and a few fields. An item names its kind and keeps the values as keys of its own:

```yaml
type: note
title: Paper lantern
kind: project
stage: Active
next: Glue the last three ribs
people:
  - "[[mina-okafor]]"
cover: print:moon
```

`.cabinet/kinds.json` holds the kinds. The file appears when you first change one; until then Cabinet uses its own: project, idea, class, reading, person, note and daily note. The last two are always there.

```json
{
  "kinds": [
    {
      "id": "project",
      "name": "Project",
      "plural": "Projects",
      "icon": "box",
      "color": "green",
      "types": ["project"],
      "folder": "Projects",
      "view": "cards",
      "groupBy": "stage",
      "covers": true,
      "fields": [
        { "id": "stage", "label": "Status", "type": "select", "options": [{ "name": "Active", "color": "green" }, { "name": "Parked", "color": "gold" }] },
        { "id": "next", "label": "Next", "type": "text" },
        { "id": "people", "label": "People", "type": "items", "kind": "person" }
      ]
    }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `id` | What `kind:` says in the frontmatter: small letters, numbers and `_` |
| `icon` | A [Lucide](https://lucide.dev/icons/) icon name, one of those in `apps/web/src/lib/icons.ts` |
| `color` | `green`, `purple`, `gold`, `blue`, `orange`, `teal`, `pink`, `red` or `gray` |
| `types` | Items of these types are of this kind when they don't name one |
| `folder` | Where new ones go, under `notes/` |
| `view` | How its page opens: `cards`, `board` or `table` |
| `groupBy` | The select field a board has its columns by. Filters know it as `stage` |
| `covers` | Items without a picture of their own get a print |

| Field type | In the frontmatter |
| --- | --- |
| `text` | `next: Glue the last three ribs` |
| `select` | One of its `options`, spelled the same: `stage: Active` |
| `date` | `last_talked: 2026-12-31` |
| `url` | `link: https://example.org` |
| `number` | `serves: 4` |
| `progress` | How many of how many: `progress: 4/12` |
| `items` | Links to other items: `people: ["[[mina-okafor]]"]`. With `kind`, only items of that kind are offered. They count as backlinks |

A field can't be called after a key Cabinet uses itself (`title`, `tags`, `status` and the others above). Deleting a kind or a field leaves the values in the notes.

## Days

A daily note is `notes/Daily/2026-12-31.md`, a note with `kind: day` and the date in words as its title. It is made when you first write in it. A note in another folder that is named after a day is that day's note too. Link to a day as `[[2026-12-31]]`. What you made and changed that day comes from the `created` and `updated` times of your items. Days go by your own clock: Cabinet remembers the time zone your browser last had.

## Tasks

A task is a checkbox in any note. Cabinet gathers them in one list, and ticking one there ticks it in the note.

```markdown
- [ ] Call the framer due:2026-12-31
- [ ] Find a belt that fits due:2027-02
- [x] Buy rice flour
```

`due:` takes a day, or a month for some time that month. Checkboxes under `## Content`, `## Timestamps` and in code don't count, and in something you saved neither does anything after `## Content`.

## Home and pins

`.cabinet/layout.json` holds how you arranged Home and what you pinned. Like `kinds.json`, it appears with your first change, is committed, and can be edited by hand. Renaming a folder, a canvas or a stage changes it here too, and deleting something in Cabinet takes its pin out.

```json
{
  "pins": ["canvas:main", "item:01JDX3KRVN7YBJK8F0QGWCM6AE"],
  "home": [
    { "width": 0.8, "blocks": [{ "id": "photo-1", "type": "photo", "src": "print:wave", "height": 236 }] },
    { "width": 1.6, "blocks": [{ "id": "working", "type": "kind", "kind": "project", "where": { "stage": "Active" }, "limit": 3 }] }
  ]
}
```

Home has up to four columns. `width` is a column's share next to the others. Blocks go from top to bottom:

| Block | Shows | Takes |
| --- | --- | --- |
| `photo` | A picture | `src` (as `cover` above), `height` in pixels, `y` (0 to 100, which part shows) |
| `today` | The date and today's note | |
| `pages` | Things picked by hand | `items` (refs), `title` |
| `kind` | Items of a kind | `kind`, `title`, `view` (`cards` or `list`), `where`, `limit` |
| `tasks` | What is on deck | `title`, `limit` |
| `found` | What Cabinet or an agent found | |
| `progress` | How far along something is | `item` (a ref). Without it, whatever has a progress field |
| `inbox` | What just came in | `title`, `limit` |
| `calendar` | The month | |
| `canvas` | A canvas | `canvas` (its slug), `height` |
| `text` | Your own words | `text`, in Markdown |
| `past` | Something saved a while ago | |

Blocks and keys Cabinet doesn't know stay in the file. A pin it can't read and a fifth column go the next time it saves.

When there is a mistake in `layout.json` or `kinds.json`, Cabinet uses its own until you fix it, and saves nothing over yours.

Pins and blocks point at things with a **ref**:

| Ref | Points at |
| --- | --- |
| `item:<id>` | An item. A slug works too, and is saved as the id |
| `kind:project` | The page of a kind |
| `canvas:main` | A canvas |
| `day:2026-12-31` | A day |
| `folder:Econ 101/Week 1` | A note folder |
| `search:stage:parked` | A search, kept as you typed it |
| `home`, `today`, `tasks`, `library`, `folders`, `inbox`, `canvases`, `graph`, `chat`, `profile`, `settings` | A place in Cabinet |

## Finds

"Found overnight" shows up to three finds: two items that belong together, something to pick up again, or an idea. Cabinet looks once a day, and agents can leave one too. They live in `state.sqlite`, with what you kept and dismissed, so that none comes back. Keeping a link between two items writes it into the note under `## Related`.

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
| `> [!green] Title` | A coloured block, in any of the [colours](#kinds-and-fields) of kinds |
| `> [!green\|half] Title` | A block half as wide. Two in a row stand side by side, and three with `\|third` |
| `- [ ] text due:2026-12-31` | A [task](#tasks) |
| `==text==` | Highlighted text |

Typing `@` in a note picks something to link and writes the same `[[slug]]`.

Markdown code is excluded from wikilink parsing. The resolver considers filenames, titles and aliases, and the index records backlinks and unresolved links. Prefer unique slugs; ambiguous duplicate titles are not a namespace system.

App renames preserve IDs and rewrite references to old names, folder links included. Renaming files in another editor does not run the app's reference-rewrite operation. External file edits are watched, reindexed and sent to the browser over SSE.

Videos can include:

```markdown
## Timestamps
- [04:12](https://youtu.be/VIDEO_ID?t=252) A useful detail about placement
```

## Projects from older libraries

New projects are notes with `kind: project`. Older ones are items with `type: project` under `projects/`. They show with your other projects and keep their own format. Their frontmatter can include `kind` (`hobby`, `learning`, `writing`, `build`), `intent`, `project_status` (`active`, `paused`, `done`) and `view` (`cards`, `list`).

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
| `.cabinet/kinds.json` | Your kinds and their fields | Keep it | Committed / included |
| `.cabinet/layout.json` | Home and the pins | Keep it | Committed / included |
| `.cabinet/index.sqlite*` | Item records, links, tags, tasks and full-text search | Yes, from library files | Ignored / excluded |
| `.cabinet/cache/` | Embedding cache/vector store and cached media | Recomputable/refetchable, sometimes needs models/network | Ignored / excluded |
| `.cabinet/thumbs/` | Generated thumbnails | Yes | Ignored / excluded |
| `.cabinet/state.sqlite*` | Chat history, suggestions, finds, digests, opens and Telegram deduplication state | **No**, not byte-for-byte recoverable from Markdown | Ignored / excluded |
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
