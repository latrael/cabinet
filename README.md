<div align="center">

# Cabinet

**Everything you save, in one place you own, and memory your AI agents can use.**

Save links, articles, PDFs, videos, images, voice notes and your own thoughts. Cabinet keeps them as plain Markdown on your disk, links them together, and lets your agents read from and write to them.

[![License: MIT](https://img.shields.io/badge/license-MIT-1f1d1a.svg)](LICENSE)
[![Node.js 24.12+](https://img.shields.io/badge/node-24.12%2B-1f1d1a.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%2B%20HTTP-1f1d1a.svg)](docs/AGENTS-MCP.md)
[![Local-first](https://img.shields.io/badge/local--first-plain%20Markdown-1f1d1a.svg)](docs/STORAGE.md)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Agents](#connect-your-ai-agents) · [Docs](#docs)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/canvas-dark.png">
  <img alt="A Cabinet canvas: saved items as cards, grouped and joined by labelled arrows" src="docs/readme/canvas-light.png">
</picture>

</div>

## Why Cabinet

- **Bookmarks forget why you saved them.** Cabinet asks why, keeps the full text, and links it to what you already have.
- **Your notes and your sources live apart.** Here they share one library, with projects, links and canvases on top.
- **AI assistants start every chat from zero.** Over [MCP](docs/AGENTS-MCP.md), your agents can search your library, read project briefs and save what they learn.

The app runs on your machine. Your library is a folder of Markdown files under Git, and you can open it in any editor or in Obsidian.

## What you can do

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/capture-dark.png">
  <img alt="The capture sheet with a quote, a reason linking to a project, and suggested connections" src="docs/readme/capture-light.png">
</picture>
<h3>Capture with context</h3>
Paste a link, drop a file or type a thought. Write why it matters, <code>[[link]]</code> it, and accept suggested connections. Articles, PDFs and audio are extracted in the background.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/reader-dark.png">
  <img alt="An article in the reader with notes, projects, backlinks and related items" src="docs/readme/reader-light.png">
</picture>
<h3>Read and connect</h3>
Clean reader text sits beside your notes. Backlinks, projects, canvases and related items show up on their own.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/project-dark.png">
  <img alt="A project with material in sections, a checklist and open questions" src="docs/readme/project-light.png">
</picture>
<h3>Run projects</h3>
Gather material into sections, then track a checklist, open questions and notes for each project, without copying a single file.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/search-dark.png">
  <img alt="Search results with highlighted matches and where each one matched" src="docs/readme/search-light.png">
</picture>
<h3>Find anything</h3>
Keyword search works offline and shows where each result matched. Add a model for meaning search and cited answers from <b>Ask</b>.
</td>
</tr>
</table>

Also included: **canvases** with labelled arrows (JSON Canvas files that Obsidian can open), a **graph** view, light and dark themes, **Telegram** capture with local voice transcription, and a native **Mac app**.

## How it works

```mermaid
flowchart LR
    You["Web · Mac app · CLI · Telegram"] --> Server["Cabinet server"]
    Agents["AI agents (MCP)"] <--> Server
    Server <--> Library[("~/Cabinet<br/>Markdown + Git")]
    Server <--> Index[("SQLite index")]
```

1. **Your library is a folder.** Every item is a Markdown file with YAML frontmatter and `[[wikilinks]]`, plus its original attachment. Each change is a Git commit.
2. **The server sits on top of it.** One Node process serves the UI, watches for edits from other apps, and keeps a search index that you can delete and rebuild at any time.
3. **AI is optional.** Capture, reading, linking and keyword search need no AI. Add [Ollama](https://ollama.com) or an Anthropic or OpenAI key for meaning search and Ask.

## Quick start

You need Node.js 24.12+, pnpm 10 and Git.

```sh
git clone https://github.com/latrael/cabinet.git && cd cabinet
pnpm install --frozen-lockfile && pnpm build
pnpm cabinet init "$HOME/Cabinet"
pnpm start
```

Then open **http://localhost:4747**. Your library lives in `~/Cabinet`, separate from the app.

**Try the demo library first:**

```sh
pnpm cabinet init "$HOME/Cabinet-Demo" --sample
pnpm cabinet start --library "$HOME/Cabinet-Demo" --no-ai --no-telegram
```

There are also guides for [Docker](docs/SETUP.md#docker), [the Mac app](apps/mac/README.md) and [running in the background on macOS](docs/SETUP.md#macos-background-service).

## Connect your AI agents

```sh
claude mcp add cabinet -- node /path/to/cabinet/apps/cli/src/main.ts mcp --agent claude-code
```

Agents can `search`, get a project briefing with `get_context`, `capture`, write notes, lay items out on canvases, and propose `memories` that you approve. Each change is a Git commit under the agent's name, so `git log --author=agent:` shows exactly what it did. See [Agents & MCP](docs/AGENTS-MCP.md) for Claude Desktop, Cursor and remote agents over HTTP.

## Docs

| | |
| --- | --- |
| [Setup](docs/SETUP.md) | Install, Docker, launchd, AI providers, network access, backups |
| [Storage format](docs/STORAGE.md) | Folder layout, frontmatter, links, projects, canvases |
| [Agents & MCP](docs/AGENTS-MCP.md) | Connecting agents and the full tool reference |
| [Telegram & voice](docs/TELEGRAM.md) | Mobile capture and local transcription |
| [Mac app](apps/mac/README.md) | Building the native app |
| [Limitations](docs/LIMITATIONS.md) | What's tested, and what isn't yet |
| [Screen tour](docs/screenshots/README.md) | Every screen, step by step |

## Development

```sh
CABINET_LIBRARY="$HOME/Cabinet-Demo" pnpm dev   # Vite on :5173, API on :4747
pnpm test && pnpm lint && pnpm typecheck && pnpm e2e
```

The monorepo has `apps/web` (React + Vite), `apps/server` (Hono), `apps/cli`, `apps/mac` (SwiftUI), and `packages/core`, `packages/ai` and `packages/mcp`. To regenerate the README images, run `pnpm exec playwright test e2e/readme-screenshots.spec.ts`.

## License

[MIT](LICENSE)
