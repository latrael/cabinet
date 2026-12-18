# Cabinet

**Your idea library: throw things at it from anywhere, and Cabinet reads, files and connects them. Plain Markdown on your own box, shared with your AI tools through one short profile.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24.12%2B%20%28tested%20on%2026%29-339933.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%26%20HTTP-6e56cf.svg)](docs/AGENTS-MCP.md)

[What it is](#what-is-cabinet) · [How it works](#how-it-works) · [User flow](#user-flow) · [Quick start](#quick-start) · [Technical details](#technical-details)

---

## What is Cabinet?

Cabinet is where links, videos, half-formed ideas and voice thoughts collect and connect. It is four things:

1. **An inbox that fills itself.** Share from your iPhone, dictate a thought, forward an email, send it to Telegram, use the bookmarklet, or ask an agent. Capture never asks a question.
2. **A library that organizes itself.** In the background Cabinet extracts articles, PDFs and YouTube transcripts, transcribes voice memos, then writes a title, a short summary and tags, and links each new thing to the closest things you already have. Every change is a git commit you can revert.
3. **A place to wander.** The Today page shows what came in, what it connects to, and one or two older things from your past that relate to it.
4. **One short profile of how you work** (`profile.md`), the only thing your AI tools load every time. Everything else they look up through [MCP](docs/AGENTS-MCP.md) only when your request touches your own ideas or saved material. Agents can suggest profile edits; you accept or dismiss them.

## How it works

Cabinet intentionally separates **the application** from **your library**:

```mermaid
flowchart LR
    Inputs["Web UI, Mac app, CLI & Telegram"] --> Server["Cabinet Server"]
    Server <--> Library["Your Library Folder (~/Cabinet)"]
    Server <--> Index["Local SQLite Index (FTS5 + Vectors)"]
    Agents["AI Agents via MCP (stdio / HTTP)"] <--> Server
    Optional["Optional AI & Speech (Ollama / API · whisper.cpp)"] <--> Server
```

1. **Your library is just a folder** (`~/Cabinet` by default, outside this repository). Everything you save is stored as human-readable Markdown with YAML frontmatter, `[[wikilinks]]`, and original attachments, versioned automatically in a local Git repository.
2. **Cabinet runs locally on top of your files.** A single Node process serves the web UI (also used inside the optional [Mac app](apps/mac/README.md)), watches for external edits from any text editor, and maintains a disposable SQLite index (`.cabinet/index.sqlite`) that can be deleted and rebuilt from your Markdown files at any time.
3. **Optional layers plug in when you want them.** Core capture, reading, editing, `[[linking]]`, and keyword search work offline with zero AI setup. Add **Ollama** (or your own Anthropic/OpenAI key) for semantic search, library chat, and suggested enrichment; connect **MCP** for AI agents; or pair a **Telegram bot** with local `whisper.cpp` for mobile and voice capture.

## User flow

1. **Capture in one or two taps.** iPhone Share Sheet and voice Shortcuts ([setup](docs/IPHONE.md)), email forwarding ([setup](docs/EMAIL.md)), Telegram, a bookmarklet, paste into the web app, or "Save to Cabinet" from nabilcode.
2. **Let Cabinet file it.** Extraction, transcripts, summary, tags and up to three connections happen on their own, in a durable job queue that resumes after a restart.
3. **Open Today.** Keep or archive what came in, follow its connections, add a thought, and look at what resurfaced from your past.
4. **Browse the Library and lay things out on Canvases.** Search by meaning or keyword with match explanations, filter by kind and tag, and draw labelled arrows between ideas on open [JSON Canvas](https://jsoncanvas.org) files.
5. **Keep your Profile short and true.** Edit it by hand or accept suggestions from agents; nabilcode injects it into every new thread.

## Screenshots

All screenshots below use the included synthetic demo library (`sample-library/`). See the [full screenshot walkthrough](docs/screenshots/README.md) for every screen.

| | |
| --- | --- |
| ![Saving a link with a reason and suggested connections](docs/screenshots/02-capture-sheet.png)<br>**Capture** a link, record why you saved it, and link it to existing items. | ![An extracted article with notes and connections](docs/screenshots/03-article.png)<br>**Read** extracted articles alongside your notes and connections. |
| ![Today: new captures with what they connect to](docs/screenshots/00-today.png)<br>**Today** shows what came in, already titled, tagged and connected. Keep or archive in one tap. | ![The profile page with suggested edits](docs/screenshots/17-profile.png)<br>**Profile** is one short page your AI threads read; agents suggest edits, you accept them. |
| ![A linked Markdown note in the editor](docs/screenshots/05-note-editor.png)<br>**Notes** use plain Markdown with `[[links]]` and live backlinks. | ![Search results with match explanations](docs/screenshots/11-search.png)<br>**Search** explains exactly where and why each result matched. |
| ![A canvas with library cards, a Lighting group and labelled arrows such as Supports and Derives from](docs/screenshots/14-canvas.png)<br>**Canvases** lay items out freely, with groups and labelled arrows between them. | ![The canvas library drawer open, with an item being dragged onto the canvas](docs/screenshots/15-canvas-library.png)<br>**Library drawer** drags anything you have saved onto a canvas. |

## Quick start

### Prerequisites

- **Node.js 24.12+** (tested with **Node 26**)
- **pnpm 10.32.1** (`npm install -g pnpm@10.32.1`)
- **Git**

### Run locally

```sh
git clone https://github.com/latrael/cabinet.git
cd cabinet
pnpm install --frozen-lockfile
pnpm build
pnpm cabinet init "$HOME/Cabinet"
pnpm start
```

Open **[http://localhost:4747](http://localhost:4747)**. Your library starts empty at `~/Cabinet` and stays completely separate from the cloned app repository.

<details>
<summary>Try it with the sample library (without touching your own folder)</summary>

```sh
pnpm cabinet init "$HOME/Cabinet-Demo" --sample
pnpm cabinet start --library "$HOME/Cabinet-Demo" --no-ai --no-telegram
```

</details>

<details>
<summary>Use a custom library path</summary>

```sh
pnpm cabinet path "/absolute/path/to/My Cabinet"
pnpm cabinet init
pnpm start
```

</details>

<details>
<summary>Run with Docker</summary>

The container image includes the built web app, Node, Git, `ffmpeg`, and `whisper.cpp`. Your library and optional speech models are host-mounted so nothing personal is baked into the image.

Follow the [Docker setup guide](docs/SETUP.md#docker) to configure `.env`, initialize your library, set an access passphrase, and start via `docker compose`.

</details>

<details>
<summary>Use the Mac app</summary>

`apps/mac` is a thin native wrapper: a SwiftUI window with a `WKWebView` that loads the web UI from a Cabinet server on this Mac or on another machine (LAN or Tailscale). It adds native window chrome, menu shortcuts (⌘N capture, ⌘K palette, ⌘F search), and a clear screen when the server can't be reached. It needs macOS 14+ and Xcode 16+ to build:

```sh
cd apps/mac
xcodebuild -project Cabinet.xcodeproj -scheme Cabinet -configuration Release \
  -derivedDataPath build/DerivedData build
./scripts/build-dmg.sh   # optional: build/Cabinet-<version>.dmg
```

For a remote or passphrase-protected server, create a **device token** in **Settings → Capture → Devices** and paste it into the app's settings. See the [Mac app guide](apps/mac/README.md) and [device tokens](docs/SETUP.md#device-tokens-native-clients).

</details>

## Technical details

### Guides & documentation

| Guide | Covers |
| --- | --- |
| [Setup](docs/SETUP.md) | Native install, Docker, the Ubuntu + Tailscale home server, macOS `launchd`, Ollama/AI keys, device tokens, backups, and restore |
| [iPhone capture](docs/IPHONE.md) | Share Sheet, voice and voice-memo Shortcuts, and adding Cabinet to the Home Screen |
| [Email capture](docs/EMAIL.md) | Forwarding to a Gmail account Cabinet polls over IMAP |
| [Storage format](docs/STORAGE.md) | Folder layout, YAML frontmatter schema, `[[links]]`, project syntax, canvases, Git history, and `.cabinet/` internals |
| [Agents & MCP](docs/AGENTS-MCP.md) | Local `stdio` and authenticated HTTP `/mcp` setup, agent Git attribution, and full MCP tool reference |
| [Mac app](apps/mac/README.md) | Building and running the native wrapper, choosing a server, shortcuts, and the `.dmg` workflow |
| [Telegram & voice](docs/TELEGRAM.md) | Long-polling bot pairing, mobile capture, and local `whisper.cpp` transcription |
| [Limitations](docs/LIMITATIONS.md) | Current scope, security model, backup caveats, and verification boundaries |
| [Screenshots](docs/screenshots/README.md) | Visual tour of Today, capture, reader, editor, search, profile, capture settings, Telegram and canvases |

### Repository layout

```text
cabinet/
  apps/
    web/            React + Vite + Tailwind web client (CodeMirror 6 editor, d3-force graph)
    server/         Hono HTTP API, SSE live updates, capture pipeline, durable jobs, auth, Telegram bot, email
    mac/            Native macOS wrapper (SwiftUI + WKWebView) that loads the web UI from a server
    cli/            `cabinet` CLI (`init`, `start`, `mcp`, `path`, `token`, `rebuild`, `export`, `restore`)
  packages/
    core/           Markdown/frontmatter parser, link resolver, node:sqlite FTS5 index, JSON Canvas storage, watcher, git
    ai/             Provider abstraction (Ollama / Anthropic / OpenAI), embeddings, chat, whisper
    mcp/            MCP server tools & resources (`stdio` and Streamable HTTP)
  sample-library/   Synthetic demo library
  docs/             Setup, storage, MCP, Telegram, and verification docs
  e2e/              Playwright browser tests
```

### Development & checks

For local development, set `CABINET_LIBRARY` to a separate test folder before starting Vite (`:5173`, proxying API requests to `:4747`):

```sh
CABINET_LIBRARY="$HOME/Cabinet-Demo" pnpm dev
```

Run the full check suite:

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm exec playwright install chromium
pnpm e2e
```

The Playwright specs start their own servers on fixed ports, so run `pnpm e2e` from one checkout at a time.

### License

[MIT](LICENSE)
