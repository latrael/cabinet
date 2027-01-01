<div align="center">

# Cabinet

**A home base for your projects, your ideas and everything you save. You arrange it yourself.**

Your pages, your day, your tasks and the links you keep are in one place, as plain Markdown on your own machine. Your AI tools can use all of it when you ask.

[![License: MIT](https://img.shields.io/badge/license-MIT-1f1d1a.svg)](LICENSE)
[![Node.js 24.12+](https://img.shields.io/badge/node-24.12%2B-1f1d1a.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%2B%20HTTP-1f1d1a.svg)](docs/AGENTS-MCP.md)
[![Local-first](https://img.shields.io/badge/local--first-plain%20Markdown-1f1d1a.svg)](docs/STORAGE.md)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Agents](#connect-your-ai-tools) · [Docs](#docs)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/home-dark.png">
  <img alt="Home: pictures, the day and its note, tasks, projects, a calendar and what was found overnight" src="docs/readme/home-light.png">
</picture>

</div>

## Why Cabinet

- **You decide how it is laid out.** You choose what is on Home, which kinds of things there are and what each one keeps track of.
- **Saving takes one tap.** Share from your iPhone, dictate a thought, forward an email, message Telegram, or paste. Cabinet reads what you saved, gives it a title, a summary and tags, and links it to what you have.
- **Your AI tools can use it too.** They can find what you saved, add to your day, tick off a task or move a project along, each time you ask.

Everything is a Markdown file under Git in a folder you own. Open it in any editor, and undo any change with `git revert`.

## What you can do

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/arrange-dark.png">
  <img alt="Home while it is being arranged, with the blocks that can be added" src="docs/readme/arrange-light.png">
</picture>
<h3>Arrange your Home</h3>
Put blocks where you want them: a picture, today's note, what is on deck, the projects you are working on, a calendar, a canvas, your own words. Pin what you use most in the sidebar.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/project-dark.png">
  <img alt="A project page with a cover, its fields on the left and coloured blocks side by side" src="docs/readme/project-light.png">
</picture>
<h3>Give things a kind</h3>
Projects, ideas, classes, reading and people each have a colour, an icon and fields of their own, such as a stage or a next step. Change them, or make a kind for recipes, trips or whatever you keep.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/board-dark.png">
  <img alt="Ideas on a board, with a column for each stage" src="docs/readme/board-light.png">
</picture>
<h3>See where things stand</h3>
The list of a kind shows as cards, as a table, or as a board with a column for each stage. What is parked or done sits quietly at the end.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/day-dark.png">
  <img alt="The note of a day, with a calendar and what is coming up next to it" src="docs/readme/day-light.png">
</picture>
<h3>Write down your day</h3>
Each day has a note, next to what you made, what you changed and what is due. Any checkbox in any note is a task, with a date if you give it one, and all of them come together in one list.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/search-dark.png">
  <img alt="Search for light with the tag lighting, and a look at the first result" src="docs/readme/search-light.png">
</picture>
<h3>Find anything</h3>
Search by word or by meaning. Narrow it down with <code>kind:project</code>, <code>stage:active</code>, <code>#lighting</code> or <code>made:last-week</code>, and see where each result matched.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/beside-dark.png">
  <img alt="An idea with the article it came from open beside it" src="docs/readme/beside-light.png">
</picture>
<h3>Put things side by side</h3>
Open a page beside the one you are on, or in a tab. Articles, video transcripts and PDFs sit next to your notes, with what links to them.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/canvas-dark.png">
  <img alt="A canvas with saved items as cards, a group and labelled arrows" src="docs/readme/canvas-light.png">
</picture>
<h3>Lay ideas out</h3>
Drag saved items onto a canvas, group them and draw labelled arrows. Tidy up lays the cards out along their arrows. Canvases are JSON Canvas files that other tools open too.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/profile-dark.png">
  <img alt="The profile page with a suggested edit from an agent" src="docs/readme/profile-light.png">
</picture>
<h3>Tell your AI tools how you work</h3>
Keep one short profile that agents read first. Agents suggest edits, and you accept or dismiss them.
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/notes-dark.png">
  <img alt="A lecture note with an equation, a highlight, coloured blocks and tasks" src="docs/readme/notes-light.png">
</picture>
<h3>Take notes</h3>
Markdown that is formatted and spaced as you type, in folders. Drop in pictures, PDFs and videos, write equations, type <code>/</code> for blocks, and use <code>@</code> or <code>[[</code> to link a note, a person or anything you saved. Notes start from templates and save as you type, offline too.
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

1. **What you save lands in the Inbox.** It is stored right away, from any source, and shows on Home.
2. **Cabinet files it in the background.** It pulls the text from articles, PDFs and YouTube, transcribes voice memos, then adds a summary, tags and up to three connections. The job queue picks up where it left off after a restart.
3. **You decide what to keep.** Keep or archive each one in a click, or say what it is: something to read, an idea, part of a project.
4. **Once a day it looks around.** "Found overnight" has up to three things, such as two notes that belong together or a project that went quiet. Keep one or dismiss it for good.

Notes, tasks, links and search by word work offline with no AI at all. Add [Ollama](https://ollama.com) or an Anthropic or OpenAI key for summaries, search by meaning and Ask, and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) for local voice transcription.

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

An agent can do in Cabinet what you can, when you ask it to:

- "What was that article about listening rooms?"
- "Park the lantern project."
- "Log that the ribs are sanded."
- "Put my classes on the left of Home."

```sh
claude mcp add cabinet -- node /path/to/cabinet/apps/cli/src/main.ts mcp --agent claude-code
```

Every change is a Git commit under the agent's name, so `git log --author=agent:` shows what it did. What an agent notices by itself waits under "Found overnight" until you keep it or dismiss it. See [Agents & MCP](docs/AGENTS-MCP.md) for Claude Desktop, Cursor and remote agents over HTTP.

## Docs

| | |
| --- | --- |
| [Setup](docs/SETUP.md) | Install, Docker, home server, launchd, AI providers, backups |
| [iPhone capture](docs/IPHONE.md) | Share Sheet, dictation and voice memo Shortcuts |
| [Email capture](docs/EMAIL.md) | Forwarding to an inbox Cabinet checks |
| [Telegram & voice](docs/TELEGRAM.md) | Bot pairing and local transcription |
| [Agents & MCP](docs/AGENTS-MCP.md) | Connecting agents and the full tool reference |
| [Storage format](docs/STORAGE.md) | Folders, frontmatter, kinds, days, tasks, Home, links, canvases |
| [Mac app](apps/mac/README.md) | Building the native app |
| [Limitations](docs/LIMITATIONS.md) | What's tested, and what isn't yet |
| [Screen tour](docs/screenshots/README.md) | Every screen, step by step |

## Development

```sh
CABINET_LIBRARY="$HOME/Cabinet-Demo" pnpm dev   # Vite on :5173, API on :4747
pnpm test && pnpm lint && pnpm typecheck && pnpm e2e
```

The monorepo has `apps/web` (React + Vite), `apps/server` (Hono), `apps/cli`, `apps/mac` (SwiftUI), and `packages/core`, `packages/ai` and `packages/mcp`. To regenerate the README images, run `pnpm exec playwright test e2e/readme-screenshots.spec.ts`.

## Pictures

Cabinet comes with nine Japanese woodblock prints for covers and Home, by Katsushika Hokusai and Utagawa Hiroshige. They are in the public domain (CC0), from the [Art Institute of Chicago](https://www.artic.edu/). Their titles are in [`apps/web/src/lib/pictures.ts`](apps/web/src/lib/pictures.ts).

## License

[MIT](LICENSE)
