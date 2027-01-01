# Connecting AI agents (MCP)

Cabinet is an MCP server. What you can do in the app, an agent can do for you when you ask:

- **Know how you work.** `get_profile` gives your short profile once per thread. Agents can suggest edits to it, and you accept or dismiss them.
- **Look things up.** `search` and `get_item` find what you saved, wrote or planned, by words, meaning, kind, stage, tag or date.
- **Keep your home base.** Agents can read your day, add to the daily note, handle tasks, move a project to another stage, write pages, arrange Home and lay out a canvas.
- **Show you something.** An agent that looks through your library on its own leaves what it noticed under "Found overnight", where you keep or dismiss it.

The server tells each client when to call Cabinet and when to stay away, so you don't need a prompt for it.

There are two ways in:

| Transport | For | Auth | Git author |
| --- | --- | --- | --- |
| **stdio** (`cabinet mcp`) | Agents on the same computer: Claude Code, Claude Desktop, Cursor, … | None. The agent runs Cabinet as a subprocess with direct file access. | `agent:<--agent name>` |
| **Streamable HTTP** (`/mcp`) | Agents elsewhere: another machine, a server, a phone app | A per-agent bearer token from **Settings → Agents** (or `cabinet token <name>`; restart an already running server after creating tokens from the CLI) | `agent:<token name>` |

Native clients you own (a Mac quick-capture app, a share extension) don't use agent tokens. They use a device token from **Settings → Capture → Devices**, which is limited to capture and records your captures as `you`; see [Device tokens](SETUP.md#device-tokens-native-clients). Device tokens are refused on `/mcp`.

Every change an agent makes is a normal git commit in your library with the agent as author, so `git log --author=agent:` shows exactly what agents did and `git revert` undoes it.

## Claude Code

```bash
claude mcp add cabinet -- node /path/to/cabinet/apps/cli/src/main.ts mcp --agent claude-code
```

Add `--library ~/Cabinet` if your library isn't the default. Or put this in `.mcp.json` / `--mcp-config`:

```json
{
  "mcpServers": {
    "cabinet": {
      "command": "node",
      "args": ["/path/to/cabinet/apps/cli/src/main.ts", "mcp", "--library", "/Users/you/Cabinet", "--agent", "claude-code"]
    }
  }
}
```


## Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "cabinet": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/path/to/cabinet/apps/cli/src/main.ts", "mcp", "--agent", "claude-desktop"]
    }
  }
}
```

Use the absolute path to Node 24.12 or newer; Node 26 is recommended. Desktop doesn't load your shell's PATH.

## Remote agents over HTTP

1. Allow network access in **Settings → Access** and set a passphrase. Tailscale does not bypass Cabinet authentication.
2. Create a token in **Settings → Agents**. It's shown once.
3. Point the agent at `http(s)://<host>:4747/mcp` with `Authorization: Bearer cab_…`:

```json
{
  "mcpServers": {
    "cabinet": { "type": "http", "url": "http://my-server:4747/mcp", "headers": { "Authorization": "Bearer cab_…" } }
  }
}
```

The HTTP endpoint is stateless (a fresh MCP session per request) and always requires an agent token, even from localhost, so every write is attributable. Harnesses can send `X-Cabinet-Thread-Title: <title>` so profile suggestions show which conversation they came from (`--thread-title` / `CABINET_THREAD_TITLE` over stdio).

## Tools

**Look things up**

| Tool | What it does |
| --- | --- |
| `get_profile` | The part of `profile.md` that goes to agents (at most 1,500 bytes: the sections above "What I'm into right now", cut at a section boundary) as JSON `{ text, hash, bytes }`. nabilcode calls it once per new thread. Empty `text` when there is no profile yet. |
| `search` | Words and meaning over everything saved, filters, or both. See [Searching](#searching). Each hit has its `kind` and `fields` and says where the words matched (title, note, content, tag, PDF text, similar meaning). |
| `get_item` | One item by id, slug, title or `[[link]]`: full Markdown (article text, transcripts, your notes), frontmatter, `kind`, `fields`, `tasks`, `hash`, backlinks and outgoing links. |
| `list_recent` | What came in lately, newest first, by `type`, `kind` or `status` (`inbox` is what you haven't looked at yet). |
| `list_notes` | Your note folders and the notes in each, or only one `folder` and what is inside it. |

**Write**

| Tool | What it does |
| --- | --- |
| `capture` | Save a URL or text when you ask, with a `kind` and `fields` if you name them. It lands in the inbox; URLs are fetched, summarized, tagged and linked in the background. Something saved before is returned as it is. |
| `create_note` | Write a note, or start a page of a `kind`. It goes in `folder`, or the folder of its kind, and starts at the kind's first stage. Reports any `[[links]]` that don't resolve yet. |
| `update_note` | Replace the body (needs `base_hash` from `get_item`; refused if the file changed since) or `append` text. Also takes `title`, `why`, `tags`, `kind` and `fields`. |
| `set_fields` | Change the kind, fields, tags or cover of an item and leave its text alone. `null` clears a field. |
| `move_note` | Move a note to another folder. Links to it keep working. |
| `link_items` | Add `[[target]]` to an item's `## Related` list with an optional note. |
| `delete_item` | Delete one item and its attached file. Needs `base_hash` from `get_item`; refused if the item changed since, or if git history is off. Reports the canvases that still have a card for it (`still_on_canvases`) and the items that still link to it (`still_linked_from`). |
| `suggest_profile_edit` | Suggest one short addition to a profile section (`section`, `change`, `reason`, optional `quote`, `thread_title`). It waits on the Profile page until you accept (and edit, if you like) or dismiss it. Accepting is a git commit authored by you. Agents can never write `profile.md`. |

**Kinds, days, tasks and Home**

| Tool | What it does |
| --- | --- |
| `list_kinds` | The [kinds](STORAGE.md#kinds-and-fields) you sort things into, each with its fields, the options of select fields and how many items it has. |
| `edit_kind` | Add a kind (`name`) or change one (`kind`). Fields and options that aren't mentioned stay. Only you can delete a kind, in the app. |
| `get_day` | One day: its daily note, the tasks due, what is overdue (today only), and what was made and changed. |
| `add_to_day` | Add Markdown to the end of a daily note, and make the note when that day has none. What is there never changes. |
| `list_tasks` | The checkboxes in all your notes with the page each is on. Filter with `due_by`, `page`, `kind` and `done`. |
| `set_task` | Add a task (`text`, `page`, `due`), or tick off, reword or date one (`task` and what changes). Without a page a new task goes in today's note. |
| `get_home` | The columns and blocks on your Home page, and the pins in the sidebar. |
| `edit_home` | One change at a time: `add`, `change`, `move` or `remove` a block, `pin` or `unpin` something. |
| `leave_find` | Leave one thing under "Found overnight". See [Finds](#finds). |

**Canvases**

| Tool | What it does |
| --- | --- |
| `list_canvases` | Every canvas with its name, slug, card (`nodes`) and arrow counts and when it was last edited. Seeds "Main" in a library that has none, as the app does. |
| `get_canvas` | One canvas (by slug or name) without parsing JSON Canvas: `cards` (each with `kind` `item`, `text`, `link`, `missing_item` or `other`, the item it shows with slug, title, type and why, the group it sits in, and its position), `groups` with the ids of their cards, and `arrows` with label, direction and a `reads` line such as `Japanese listening rooms → Supports → Choosing bulb colour temperature`. |
| `add_to_canvas` | Place library items (`{ item }`) and text cards (`{ text }`, optional `color`) on a canvas in a free spot that overlaps no card or group: next to the card they connect to (or `near`), else near the middle of the canvas. `connect` joins every new card to existing cards (a card id, the slug of an item on the canvas, a group label or a text card's text) with an optional `label` and `direction`. Items already on the canvas are not added twice; arrows still reach them. Existing cards, ids, order and unknown properties are kept. |
| `remove_from_canvas` | Take `cards` (a card id, the slug of an item on the canvas, a group label or a text card's text) and `arrows` (ids) off a canvas. The library items stay. Arrows joined to a removed card go with it; removing a group removes only its frame. A name that fits several cards is refused with their ids. |
| `delete_canvas` | Delete a whole canvas; the items on it stay. Needs `base_hash` from `get_canvas`; refused if the canvas changed since, or if git history is off. |

Values are checked before anything is written. A kind, field, option, icon or block that doesn't exist is refused with the ones that do, so an agent can correct itself:

```text
set_fields {"ref": "garden-bench", "fields": {"stage": "Shipped"}}
→ “Shipped” isn't an option for stage. Options: Active, Parked, Done.
```

Older versions had `remember`, `recall`, `get_context`, `create_project`, `add_to_project`, `list_projects`, `get_backlinks` and `get_graph`. They are gone: `get_profile` and `search` cover the first three, a project is a kind like any other, and `get_item` returns backlinks.

### When agents should (and shouldn't) call Cabinet

| Prompt | Expected |
| --- | --- |
| "What was that video about sleep I saved?" | `search`, then `get_item` |
| "Did I save anything about home-server backups?" | `search` |
| "Pull up my ideas on agent memory and write a plan" | `search`, `get_item`, maybe `create_note` if asked to save it |
| "What am I working on?" | `search` with `kind` project and `stage` Active |
| "Save this link to Cabinet" | `capture` |
| "That's an idea, save it" | `capture` with `kind` idea |
| "Park the lantern project" | `set_fields` |
| "Give projects a Waiting stage" | `edit_kind` |
| "What's on today?" | `get_day` |
| "Log that the ribs are sanded" | `add_to_day` |
| "Remind me to ring the framer on Friday" | `set_task` |
| "Put my classes on the left of Home" | `get_home`, then `edit_home` |
| "Take the lamp off my Main canvas" | `get_canvas`, then `remove_from_canvas` |
| "Put a summary of this in my econ notes" | `list_notes`, then `create_note` with a `folder` |
| "Delete that sourdough note" | `search`, `get_item`, then `delete_item` |
| "Fix this TypeScript error" | no Cabinet call |
| "Explain how TCP slow start works" | no Cabinet call |

### Searching

`query` takes words and the same filters as the search box in the app. `kind`, `fields`, `tags` and `type` do the same as arguments.

| In `query` | Finds |
| --- | --- |
| `kind:project`, `is:idea` | Items of a kind, by its id or name |
| `stage:active`, `status:parked` | The stage, whatever the kind calls that field |
| `next:"call Sam"`, `people:mina-okafor` | Any field of your kinds |
| `#lighting`, `tag:lighting` | A tag |
| `is:inbox`, `is:archived`, `is:pinned` | Where it is in the library, or in the sidebar |
| `has:tasks`, `no:tags`, `has:picture`, `no:next` | What an item has, or a field that is filled in |
| `made:2026-12`, `made:dec-23`, `changed:last-week` | When it was made or changed |
| `-vinyl`, `-#vinyl`, `-kind:idea` | Everything but that |

Words find archived items too, and each hit has its `status`. Filters without words give a list, last changed first, with the `total`, and leave archived items out unless you ask for them. `read_as` shows how the query was read, and `note` names a filter that doesn't exist.

```json
{ "query": "paper", "kind": "project", "fields": { "stage": "Active" } }
```

### Kinds and fields

Field values go in `fields`, by id: text, a number, a date (`2026-12-31`, `today`), progress (`"4/12"`), or a list of slugs for fields that hold items.

Start a page of a kind with `create_note`:

```json
{ "title": "Paper lantern", "kind": "project", "body": "A floor lantern for the reading corner.\n",
  "fields": { "next": "Draw it at full size", "people": ["mina-okafor"] } }
```

Give a kind one more stage, or make a new kind, with `edit_kind`:

```json
{ "kind": "project", "fields": [{ "id": "stage", "options": ["Waiting"] }] }
```

```json
{ "name": "Recipe", "icon": "chef-hat", "color": "red",
  "fields": [{ "label": "Stage", "options": ["To try", "A keeper"] }, { "label": "Serves", "type": "number" }] }
```

To put options or fields in another order, name all of them. Renaming an option takes three steps: add the new one, move the items with `set_fields`, and take the old one away with `remove_options`. Values of an option or field that is taken away stay in the notes, and the answer says how many.

### Days and tasks

A day starts and ends by your clock. Cabinet remembers the time zone your browser last had, so an agent on a server elsewhere writes in the right daily note.

Add a task with `set_task`, then tick it off:

```json
{ "text": "Ring the framer", "due": "tomorrow", "page": "paper-lantern" }
```

```json
{ "task": "Ring the framer", "done": true }
```

`set_task` finds a task by its words, as `list_tasks` gives them. When two read the same it asks for `page` and `line`.

### Home

`get_home` names each block by an id, which `edit_home` takes. Columns count from the left and positions from the top, both from 1. Four changes, each a call of its own:

```json
{ "op": "add", "type": "kind", "set": { "kind": "class", "view": "list" }, "column": 1, "position": 1 }
```

```json
{ "op": "change", "block": "working", "set": { "limit": 5 } }
```

```json
{ "op": "move", "block": "calendar", "column": 1 }
```

```json
{ "op": "pin", "ref": "item:paper-lantern" }
```

[Storage](STORAGE.md#home-and-pins) lists the blocks and what each takes. A `base_hash` from `get_home` or `list_kinds` is optional. With one, the change is refused if Home or the kinds changed since.

### Finds

For agents that look through the library on their own, such as a nightly run. A find is a `link` between two items, something to pick up `next`, or an `idea`, in one or two sentences. At most three wait at once, and nothing is shown twice, whether you kept it or dismissed it. Agents are told to keep personal and sensitive facts out of finds: health, money, other people's business.

```json
{ "type": "link", "items": ["glue-tests", "paper-lantern"],
  "text": "The glue tests answer a question the paper lantern still has open." }
```

### Canvases

Canvas writes go through the same store as the app's saves: the file is validated and written atomically, committed as `agent:<name>: add 2 cards and 1 arrow to canvas “Main”`, and announced to open pages. A canvas page with no unsaved edits shows the new cards straight away; one with unsaved edits opens the conflict dialog (keep mine, use theirs, or save mine as a copy). If the file changes between the tool's read and its save, the tool re-plans on the new version, so the owner's edit is never overwritten.

### Deleting

Changes are normally committed in batches, up to 30 seconds after they happen. The three removing tools commit the current version first, so something you wrote a moment ago can still be brought back from git. If that commit fails, nothing is removed. With git history off, `delete_item` and `delete_canvas` refuse; `remove_from_canvas` still works. The tools carry MCP's `destructiveHint`, which clients can use to ask you before running them.

Every item is also an MCP resource at `cabinet://item/{id}` (Markdown).

## Agents with plain file access

Agents that can read files but don't speak MCP can read `AGENTS.md` at the root of the library. It explains the folders, frontmatter, kinds, daily notes, tasks, Home and links. Changes they make on disk are picked up by Cabinet's file watcher and committed as `you`.

Cabinet replaces an `AGENTS.md` from an older version with the current one when it starts. If you changed yours, it stays as you left it. To get the current one, delete yours and start Cabinet again.

For containers, use the same HTTP transport with a token from Settings. Docker browser access needs an initial passphrase set through the CLI; see [Setup](SETUP.md#docker). Do not add real bearer tokens to committed example files.
