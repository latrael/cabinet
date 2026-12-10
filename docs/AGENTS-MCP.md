# Connecting AI agents (MCP)

Cabinet is an MCP server, so any MCP-capable agent can use your library as memory and context. There are two ways in:

| Transport | For | Auth | Git author |
| --- | --- | --- | --- |
| **stdio** (`cabinet mcp`) | Agents on the same computer: Claude Code, Claude Desktop, Cursor, … | None. The agent runs Cabinet as a subprocess with direct file access. | `agent:<--agent name>` |
| **Streamable HTTP** (`/mcp`) | Agents elsewhere: another machine, a server, a phone app | A per-agent bearer token from **Settings → Agents** (or `cabinet token <name>`; restart an already running server after creating tokens from the CLI) | `agent:<token name>` |

Native clients you own (a Mac quick-capture app, a share extension) don't use agent tokens. They use a device token from **Settings → Devices**, which is limited to capture and records your captures as `you`; see [Device tokens](SETUP.md#device-tokens-native-clients). Device tokens are refused on `/mcp`.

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

Tested with Claude Code 2.1: `claude -p "call get_context for 'reading corner lighting', then remember …" --mcp-config cabinet.json` returned the project intent from the library and proposed `memories/reading-corner-lamp-height.md`, committed as `agent:claude-code`.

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

The HTTP endpoint is stateless (a fresh MCP session per request) and always requires an agent token, even from localhost, so every write is attributable. Tokens with the `review` scope (`cabinet token <name> --review` or the "Can review memory proposals" checkbox) are for harnesses reviewing proposals over `/api/memory/*` and are refused on `/mcp`.

## Tools

| Tool | What it does |
| --- | --- |
| `search` | Keyword + meaning search. Each hit says where it matched (title, note, content, tag, PDF text, similar meaning). |
| `get_item` | Full Markdown, frontmatter, `hash`, backlinks, projects and outgoing links for one item (by id, slug, title or `[[link]]`). |
| `get_context(topic)` | A compact briefing for agents: relevant approved memories, projects (intent, material, open questions, to-dos), and notes/sources with why they were saved and short excerpts. |
| `list_recent` | Newest items, optionally by type or status. |
| `list_projects` | Projects with status, kind, intent and section names. |
| `get_backlinks` | What links to an item, including projects and their per-project context. |
| `get_graph` | The neighbourhood of an item, 1–3 hops. |
| `capture` | Save a URL or text (quote/text/note) to the inbox, or straight into a project. URLs are fetched in the background. |
| `create_note` | Write a note; reports any `[[links]]` that don't resolve yet. |
| `create_project` | Create a project in `projects/<slug>.md` with optional `kind`, `intent`, `tags`, and initial `notes`. Idempotent: returns `{ created: false, duplicate: true, … }` if a matching project already exists. Call `list_projects` (or `search`) first and only create when genuinely starting a new ongoing project or repo. |
| `update_note` | Replace the body (needs `base_hash` from `get_item`; refused if the file changed since) or `append` text. |
| `link_items` | Add `[[target]]` to an item's `## Related` list with an optional note. |
| `add_to_project` | Reference an item in a project's `## Material`, in a section, with context. |
| `remember` | Propose a short durable fact in `memories/` (`status: inbox`, `memory.lifecycle: proposed`) with optional `thread_id`, `project`, and `sources` (`{ item?, url?, quote? }`). Returns `{ outcome: "proposed", remembered: false, id, slug, path, status: "proposed" }`. Omit `project` for general/owner-level facts; look up existing projects before creating one. Not returned by `recall` or `get_context` until approved by the owner. |
| `recall` | Search approved memories. |
| `list_canvases` | Every canvas with its name, slug, card (`nodes`) and arrow counts and when it was last edited. Seeds "Main" in a library that has none, as the app does. |
| `get_canvas` | One canvas (by slug or name) without parsing JSON Canvas: `cards` (each with `kind` `item`, `text`, `link`, `missing_item` or `other`, the item it shows with slug, title, type and why, the group it sits in, and its position), `groups` with the ids of their cards, and `arrows` with label, direction and a `reads` line such as `Japanese listening rooms → Supports → Choosing bulb colour temperature`. |
| `add_to_canvas` | Place library items (`{ item }`) and text cards (`{ text }`, optional `color`) on a canvas in a free spot that overlaps no card or group: next to the card they connect to (or `near`), else near the middle of the canvas. `connect` joins every new card to existing cards (a card id, the slug of an item on the canvas, a group label or a text card's text) with an optional `label` and `direction`. Items already on the canvas are not added twice; arrows still reach them. Existing cards, ids, order and unknown properties are kept. |

### Memory proposal flow

Calling `remember` always creates a memory **proposal** rather than a live memory:
- The file is written to `memories/<slug>.md` with `status: inbox`, `agent: <name>`, `captured_via: mcp:<name>`, and a `memory` frontmatter block (`lifecycle: proposed`, `proposed_by`, `proposed_at`, and optional `thread_id`, `project_ids`, `sources`).
- Proposals are excluded from `recall` and `get_context` until the owner approves them (via `POST /api/memory/proposals/:id/approve` or the HTTP review API). Approving moves `status` to `library` and `memory.lifecycle` to `active`; rejecting moves `status` to `archived` and `memory.lifecycle` to `rejected`.
- Scoping rules to avoid project sprawl:
  - Keep general or owner-level facts unscoped (omit `project` on `remember`).
  - For project-scoped facts, call `list_projects` (or `search`) first to find an existing project slug.
  - Only call `create_project` when the work or fact genuinely belongs to an ongoing project or repo that does not exist yet, then pass its returned `slug` to `remember(project: ...)`.
- Harnesses can supply attribution defaults automatically: over HTTP `/mcp` via `X-Cabinet-Thread` and `X-Cabinet-Project` headers, or over stdio via `--thread`/`--project` flags (or `CABINET_THREAD_ID` / `CABINET_PROJECT` env vars). Explicit `thread_id` / `project` arguments to `remember` override those defaults.

### Canvases

Canvas writes go through the same store as the app's saves: the file is validated and written atomically, committed as `agent:<name>: add 2 cards and 1 arrow to canvas “Main”`, and announced to open pages. A canvas page with no unsaved edits shows the new cards straight away; one with unsaved edits opens the conflict dialog (keep mine, use theirs, or save mine as a copy). If the file changes between the tool's read and its save, the tool re-plans on the new version, so the owner's edit is never overwritten.

Every item is also an MCP resource at `cabinet://item/{id}` (Markdown).

## Agents with plain file access

Agents that can read files but don't speak MCP can read `AGENTS.md` at the root of the library. It explains the folder layout, frontmatter and linking conventions. Changes they make on disk are picked up by Cabinet's file watcher and committed as `you`.

For containers, use the same HTTP transport with a token from Settings. Docker browser access needs an initial passphrase set through the CLI; see [Setup](SETUP.md#docker). Do not add real bearer tokens to committed example files.
