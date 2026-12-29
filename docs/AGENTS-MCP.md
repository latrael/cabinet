# Connecting AI agents (MCP)

Cabinet is an MCP server. Agents get two things from it: your short **profile** (how you work and want AI to work with you), loaded once per thread with `get_profile`, and **on-demand lookups** into your library (`search`, `get_item`) when a request touches your own ideas, saved links, interests or past research. The tool descriptions carry that guidance, so it works in every client without per-thread prompts. Agents don't write memories; they can save things when you ask and *suggest* profile edits you accept or dismiss.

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

| Tool | What it does |
| --- | --- |
| `get_profile` | The injectable part of `profile.md` (at most 1,500 bytes: the sections above "What I'm into right now", cut at a section boundary) as JSON `{ text, hash, bytes }`. nabilcode calls it once per new thread. Empty `text` when there is no profile yet. |
| `search` | Keyword + meaning search over everything saved. Each hit says where it matched (title, note, content, tag, PDF text, similar meaning). Its description tells models to use it when the user refers to something they saved, read, watched or thought about, and not for general or coding questions. |
| `get_item` | Full Markdown (extracted article text, transcripts, your notes), frontmatter (with Cabinet's summary and tags), `hash`, backlinks and outgoing links for one item (by id, slug, title or `[[link]]`). |
| `list_recent` | Newest items, optionally by type or status (`inbox` is what you haven't looked at yet). |
| `capture` | Save a URL or text (quote/text/note) when you ask. It lands on Today; URLs are fetched, summarized, tagged and linked in the background. |
| `create_note` | Write a note when you ask, in a `folder` such as `Econ 101/Week 1` if you name one (created if missing); reports any `[[links]]` that don't resolve yet. |
| `list_notes` | Your note folders and the notes in each, or only one `folder` and what is inside it. |
| `move_note` | Move a note to another folder when you ask. Links to it keep working. |
| `update_note` | Replace the body (needs `base_hash` from `get_item`; refused if the file changed since) or `append` text. |
| `delete_item` | Delete one item and its attached file when you ask. Needs `base_hash` from `get_item`; refused if the item changed since, or if git history is off. Reports the canvases that still have a card for it (`still_on_canvases`) and the items that still link to it (`still_linked_from`). |
| `link_items` | Add `[[target]]` to an item's `## Related` list with an optional note. |
| `suggest_profile_edit` | Suggest one short addition to a profile section (`section`, `change`, `reason`, optional `quote`, `thread_title`). It waits on the Profile page for you to accept (optionally edited), or dismiss. Accepting is a git commit authored by you. Agents can never write `profile.md`. |
| `list_canvases` | Every canvas with its name, slug, card (`nodes`) and arrow counts and when it was last edited. Seeds "Main" in a library that has none, as the app does. |
| `get_canvas` | One canvas (by slug or name) without parsing JSON Canvas: `cards` (each with `kind` `item`, `text`, `link`, `missing_item` or `other`, the item it shows with slug, title, type and why, the group it sits in, and its position), `groups` with the ids of their cards, and `arrows` with label, direction and a `reads` line such as `Japanese listening rooms → Supports → Choosing bulb colour temperature`. |
| `add_to_canvas` | Place library items (`{ item }`) and text cards (`{ text }`, optional `color`) on a canvas in a free spot that overlaps no card or group: next to the card they connect to (or `near`), else near the middle of the canvas. `connect` joins every new card to existing cards (a card id, the slug of an item on the canvas, a group label or a text card's text) with an optional `label` and `direction`. Items already on the canvas are not added twice; arrows still reach them. Existing cards, ids, order and unknown properties are kept. |
| `remove_from_canvas` | Take `cards` (a card id, the slug of an item on the canvas, a group label or a text card's text) and `arrows` (ids) off a canvas. The library items stay. Arrows joined to a removed card go with it; removing a group removes only its frame. A name that fits several cards is refused with their ids. |
| `delete_canvas` | Delete a whole canvas; the items on it stay. Needs `base_hash` from `get_canvas`; refused if the canvas changed since, or if git history is off. |

Removed in the revamp: `remember`, `recall` and `get_context` (the memory store is gone; use `get_profile` + `search`), `create_project`, `add_to_project` and `list_projects` (projects left the product; project context lives in each repo's `AGENTS.md`), and `get_backlinks` / `get_graph` (`get_item` already returns backlinks).

### When agents should (and shouldn't) call Cabinet

| Prompt | Expected |
| --- | --- |
| "What was that video about sleep I saved?" | `search`, then `get_item` |
| "Did I save anything about home-server backups?" | `search` |
| "Pull up my ideas on agent memory and write a plan" | `search`, `get_item`, maybe `create_note` if asked to save it |
| "Save this link to Cabinet" | `capture` |
| "Take the lamp off my Main canvas" | `get_canvas`, then `remove_from_canvas` |
| "Put a summary of this in my econ notes" | `list_notes`, then `create_note` with a `folder` |
| "Delete that sourdough note" | `search`, `get_item`, then `delete_item` |
| "Fix this TypeScript error" | no Cabinet call |
| "Explain how TCP slow start works" | no Cabinet call |

### Canvases

Canvas writes go through the same store as the app's saves: the file is validated and written atomically, committed as `agent:<name>: add 2 cards and 1 arrow to canvas “Main”`, and announced to open pages. A canvas page with no unsaved edits shows the new cards straight away; one with unsaved edits opens the conflict dialog (keep mine, use theirs, or save mine as a copy). If the file changes between the tool's read and its save, the tool re-plans on the new version, so the owner's edit is never overwritten.

### Deleting

Changes are normally committed in batches, up to 30 seconds after they happen. The three removing tools commit the current version first, so something you wrote a moment ago can still be brought back from git. If that commit fails, nothing is removed. With git history off, `delete_item` and `delete_canvas` refuse; `remove_from_canvas` still works. The tools carry MCP's `destructiveHint`, which clients can use to ask you before running them.

Every item is also an MCP resource at `cabinet://item/{id}` (Markdown).

## Agents with plain file access

Agents that can read files but don't speak MCP can read `AGENTS.md` at the root of the library. It explains the folder layout, frontmatter and linking conventions. Changes they make on disk are picked up by Cabinet's file watcher and committed as `you`.

For containers, use the same HTTP transport with a token from Settings. Docker browser access needs an initial passphrase set through the CLI; see [Setup](SETUP.md#docker). Do not add real bearer tokens to committed example files.
