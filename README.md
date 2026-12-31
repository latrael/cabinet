<div align="center">

# Cabinet

**Save ideas from anywhere. Cabinet reads them, files them and links them for you.**

Links, videos, PDFs, voice memos and stray thoughts end up in one library of plain Markdown on your own machine. Your AI tools can look things up in it and learn how you work.

[![License: MIT](https://img.shields.io/badge/license-MIT-1f1d1a.svg)](LICENSE)
[![Node.js 24.12+](https://img.shields.io/badge/node-24.12%2B-1f1d1a.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%2B%20HTTP-1f1d1a.svg)](docs/AGENTS-MCP.md)
[![Local-first](https://img.shields.io/badge/local--first-plain%20Markdown-1f1d1a.svg)](docs/STORAGE.md)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Agents](#connect-your-ai-tools) · [Docs](#docs)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/today-dark.png">
  <img alt="Today in Cabinet: new captures with summaries, tags and what they connect to, plus older items from your past" src="docs/readme/today-light.png">
</picture>

</div>

## Why Cabinet

- **Saving should take one tap.** Share from your iPhone, dictate a thought, forward an email, message Telegram, or paste. Cabinet never asks a question first.
- **Sorting should happen without you.** Cabinet extracts the text, writes a title, a summary and tags, and links each new thing to what you already have.
- **Your AI tools should know you.** One short profile tells them how you work, and [MCP](docs/AGENTS-MCP.md) lets them search your library when a request needs it.

Everything is a Markdown file under Git in a folder you own. Open it in any editor or in Obsidian, and undo any change with `git revert`.

## What you can do

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/search-dark.png">
  <img alt="The library with a search for warm light and where each result matched" src="docs/readme/search-light.png">
</picture>
<h3>Find anything</h3>
Search by keyword or meaning, filter by kind and tag, and see where each result matched.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/reader-dark.png">
  <img alt="An article in the reader with notes, backlinks and related items" src="docs/readme/reader-light.png">
</picture>
<h3>Read and connect</h3>
Clean article text, video transcripts and PDFs sit beside your notes, with backlinks and related items.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/canvas-dark.png">
  <img alt="A canvas with saved items as cards, a group and labelled arrows" src="docs/readme/canvas-light.png">
</picture>
<h3>Lay ideas out</h3>
Drag saved items onto a canvas, group them and draw labelled arrows. Tidy up lays the cards out along their arrows so each line is easy to follow. Canvases are JSON Canvas files that Obsidian opens too.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/profile-dark.png">
  <img alt="The profile page with a suggested edit from an agent" src="docs/readme/profile-light.png">
</picture>
<h3>Teach your AI tools</h3>
Keep a short profile of how you work. Agents suggest edits, and you accept or dismiss them.
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/notes-dark.png">
  <img alt="The notes page: folders on the left, a lecture note with an equation, a callout and links in the middle, its outline and backlinks on the right" src="docs/readme/notes-light.png">
</picture>
<h3>Take notes</h3>
Folders of Markdown notes, formatted as you type. Drop in pictures, PDFs and videos, write equations, type <code>/</code> for blocks, and use <code>[[</code> to link another note, a folder or anything you saved. Notes open in tabs, start from templates, and save as you type, offline too. Fold the sidebar and the list of notes away to just write.
</td>
</tr>
</table>

## How it works

```mermaid
flowchart LR
    In["iPhone · email · Telegram<br/>web · Mac app · agents"] --> Server["Cabinet server"]
    Server --> Jobs["Extract · transcribe<br/>summarize · connect"]
    Server <--> Library[("~/Cabinet<br/>Markdown + Git")]
    Agents["AI tools (MCP)"] <--> Server
```

1. **Capture lands on Today.** Each capture is saved right away, from any source.
2. **Cabinet files it in the background.** It pulls the text from articles, PDFs and YouTube, transcribes voice memos, then adds a summary, tags and up to three connections. The job queue picks up where it left off after a restart.
3. **You decide what to keep.** Today shows what came in, what it connects to and a few older things it brings back. Keep or archive each one in a click.

Keyword search, reading and linking work offline with no AI at all. Add [Ollama](https://ollama.com) or an Anthropic or OpenAI key for summaries, meaning search and Ask, and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) for local voice transcription.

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

To capture from your phone, run Cabinet on an always-on machine: see [Home server (Ubuntu + Tailscale)](docs/SETUP.md#home-server-ubuntu--tailscale), then [iPhone](docs/IPHONE.md) and [email](docs/EMAIL.md) capture. [Docker](docs/SETUP.md#docker) and a native [Mac app](apps/mac/README.md) are also available.

## Connect your AI tools

```sh
claude mcp add cabinet -- node /path/to/cabinet/apps/cli/src/main.ts mcp --agent claude-code
```

Agents load your profile with `get_profile` and look things up with `search` and `get_item` only when a request needs them. They can also `capture`, write notes, place items on canvases or take them off, delete items and canvases when you ask, and `suggest_profile_edit`. Every change is a Git commit under the agent's name, so `git log --author=agent:` shows exactly what it did. See [Agents & MCP](docs/AGENTS-MCP.md) for Claude Desktop, Cursor and remote agents over HTTP.

## Docs

| | |
| --- | --- |
| [Setup](docs/SETUP.md) | Install, Docker, home server, launchd, AI providers, backups |
| [iPhone capture](docs/IPHONE.md) | Share Sheet, dictation and voice memo Shortcuts |
| [Email capture](docs/EMAIL.md) | Forwarding to an inbox Cabinet checks |
| [Telegram & voice](docs/TELEGRAM.md) | Bot pairing and local transcription |
| [Agents & MCP](docs/AGENTS-MCP.md) | Connecting agents and the full tool reference |
| [Storage format](docs/STORAGE.md) | Folder layout, frontmatter, links, canvases |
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
