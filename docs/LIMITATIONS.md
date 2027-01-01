# Current limitations and verification

Cabinet 0.1 is a personal, single-user application. Milestones 0–10 are implemented; the checks below describe the tested boundary rather than a claim that every provider, operating system or deployment is verified.

## Verified in milestone 10

| Check | Result |
| --- | --- |
| Vitest | 80 tests pass: core format/index/search/watcher/git/archive, server/auth/capture, AI fallback/local embeddings, MCP transports, Telegram and CLI packaging |
| TypeScript, ESLint, web production build | Pass; Vite reports an existing mixed static/dynamic-import optimization warning for the shared project module |
| Playwright | 11 browser flows pass against temporary demo libraries; final screenshots refreshed |
| Native CLI | Empty library outside the source repo, built web assets, capture and graceful shutdown with flushed git history |
| First-passphrase CLI | Hidden interactive prompt and stdin support; hashes stored, short passphrases rejected, no plaintext output |
| Docker image | Builds and runs on Docker Desktop Linux ARM64; runtime includes Git, ffmpeg and whisper.cpp v1.9.5 |
| Container smoke | Empty/sample library, passphrase login, capture/search, attachment serving, image thumbnails, PDF extraction, MCP HTTP, real OGG transcription, restart persistence, export/restore with sibling backup |
| Docker Compose | Configuration validates; documented Compose init → passphrase → up → authenticated browser API flow passes with non-root UID mapping |
| macOS launchd | Absolute-path renderer tested, XML escaping/replacement protection tested, rendered plist passes `plutil -lint`; no persistent LaunchAgent installed during verification |
| Personal content | Tests use temporary synthetic libraries, not the user's main library |

The repeatable image test is `node scripts/smoke-docker.mjs` after building `cabinet:local`. Real transcription tests skip if the model/tools are unavailable; they passed on this machine and inside the container with the mounted multilingual base model.

Earlier MCP documentation records a real Claude Code stdio check. Milestone 10 reruns SDK/transport tests and a real container HTTP client exchange, not a fresh Claude Desktop session.

## Not yet verified

- **iPhone Shortcuts on a real device, email capture against a real Gmail account, and the reboot/backup check on the home server** are documented and covered by automated tests, but need the owner's devices and accounts; see the revamp PR for what was run where.

- **Live Telegram:** middleware/API requests and Settings flows use mocks; real BotFather/phone delivery still needs an owner-supplied token.
- **Hosted AI:** no live Anthropic/OpenAI calls were made for this milestone. Keys, billing, account model access and model-specific behavior remain user setup. Choose model IDs supported by your account rather than assuming bundled defaults stay current.
- **Native Windows/Linux:** runtime paths are designed for portability, but native Windows and a bare Linux host were not tested. Linux ARM64 was tested inside Docker; Linux AMD64 image execution was not tested here.
- **Unattended operation:** no long-running launchd login/reboot/sleep test or home-server soak test was performed. The plist was rendered/linted and its Node/CLI startup path checked without installing it.
- **Real Obsidian app:** standard YAML/Markdown/wikilink compatibility has a format-level test; no vault was opened in Obsidian during this milestone.

## Canvases

Canvases (`canvases/<slug>.canvas`, see [STORAGE.md](STORAGE.md#canvases)) are checked by unit and server tests (parsing, validation, the round trip of unknown properties, the store, the API and the watcher) and by Playwright against a real server and browser:

| Check | Where |
| --- | --- |
| Create a canvas, add items from the drawer, move, connect, label, reload; the screen matches the file | `e2e/canvas-journeys.spec.ts` |
| Drawer: `L`, filter, drag to a point, click to add at the centre, click an item already there | `e2e/canvas-drawer.spec.ts` |
| Move with the 8px snap and the Alt override, resize, delete, undo and redo | `e2e/canvas-engine.spec.ts` |
| Arrows: drag from a dot, label, follow a moved card, go with a deleted card, come back with undo | `e2e/canvas-arrows.spec.ts` |
| Groups: wrap a selection, move it with its members | `e2e/canvas-cards.spec.ts`, `e2e/canvas-engine.spec.ts` |
| External edits through the API and written straight to disk; the conflict dialog and its three choices | `e2e/canvas-engine.spec.ts`, `e2e/canvas-journeys.spec.ts` |
| An agent's `add_to_canvas` or `remove_from_canvas` over MCP shows up in the open page, or opens the conflict dialog when it has unsaved edits | `e2e/canvas-mcp.spec.ts` |
| An item renamed (its card, path and `[[links]]` follow) and deleted (the Missing state) | `e2e/canvas-journeys.spec.ts`, `e2e/canvas-cards.spec.ts` |
| Canvases from Obsidian and other tools keep unknown properties and node types | `e2e/canvas-cards.spec.ts`, `e2e/canvas-arrows.spec.ts` |
| Keyboard only: create, place, connect and label two cards | `e2e/canvas-journeys.spec.ts` |
| Phone (390×844): pan, pinch, add from the bottom sheet | `e2e/canvas-journeys.spec.ts` |
| 1,000 cards are virtualised; dragging all 1,000 with 1,600 arrows has a median frame time of about 16.7 ms | `e2e/canvas-engine.spec.ts` |
| Screen-reader names, WCAG AA contrast in light and dark themes, reduced motion | `e2e/canvas-journeys.spec.ts` |

Not verified, or not supported:

- **No collaboration.** One person edits a canvas at a time. A change from another tab, editor or agent while you have unsaved edits opens the conflict dialog; there is no live merging.
- **Agents can't rearrange canvases.** The MCP tools list and read canvases, add items, text cards and labelled arrows, remove cards, groups and arrows, and delete a canvas; they cannot move or restyle cards, create groups or create a canvas (other than the "Main" canvas that listing seeds).
- **Limits.** A canvas can hold at most 5,000 nodes and 2 MB; larger files are refused, not truncated. Cards are virtualised above 300 nodes.
- **Performance** was measured in headless Chromium on a Mac, not on slower machines, Safari or Firefox.
- **Touch** (pan, pinch, connection dots, the bottom sheet) was tested with emulated touch events, not on a phone or tablet.
- **The Mac app** was not run for this check. Its View menu zoom sends the `cabinet:board-zoom` event, which the canvas handles and cancels (tested in the browser), so the window does not zoom the page as well. Files dropped on the window arrive as ordinary browser drop events, the path the capture sheet test uses.
- **Drag images.** The drawer's drag image is the real card rendered off-screen; the element is checked at the moment the drag starts, but the operating system's snapshot of it cannot be captured headless. Alt-drag to add a copy is not automated, because synthetic drags do not carry modifier keys reliably (Alt-click is tested).
- **Real Obsidian.** Round trips are checked at the file level; no vault was opened in Obsidian.
- Overlapping arrow labels are not moved apart. Two canvases edited within the same second can swap places in the list, because file times have one-second resolution.

## The home base

Kinds, daily notes, tasks, Home and finds are tested in `packages/core/test/home-base.test.ts` and `apps/server/test/home.test.ts`, and search in the `find.test.ts` of core, server and web and in `e2e/search.spec.ts`. Every agent tool for them is tested in `packages/mcp/test/home-base.test.ts`, and `e2e/agents.spec.ts` checks that what an agent changes shows in the open app. `e2e/kept.spec.ts` checks that nothing typed is lost when the server is away or the page closes. Not supported, or worth knowing:

- **Agents can't do everything you can.** They can't delete a kind, change the width of a column on Home, or put a new column anywhere but on the right. To rename a stage they add the new one, move the items and remove the old one.
- **Days go by one time zone:** the one your browser last had, or the computer's own if no browser has said. Travel moves the edges of past days too, because what was made on a day is worked out from UTC times.
- **Tasks don't repeat and don't remind you.** A date only says where they show.
- **Finds without a language model are simple:** two items that share rare tags and aren't linked, and active projects that went quiet for ten days.
- **A find left by a local agent** (`cabinet mcp`) shows the next time the page loads its data. Changes to kinds, Home and pins from there show within about a second.
- **Lists change one item at a time.** You can't select several pages in a list, and headings in a page don't fold.
- **A wide picture on Home** can be moved up and down in its frame, but not sideways or zoomed.
- **⇧-click opens a page beside the one you are on, on a canvas too.** To select several cards there, use ⌘-click or drag a box around them.
- **Words that look like filters.** `kind:`, `stage:`, `tag:`, `made:`, `has:` and the names of your fields are read as filters in a search. One that means nothing is looked for as words.

## Notes

The Notes page (`e2e/notes.spec.ts`, `packages/core/test/notes.test.ts`, `apps/server/test/notes.test.ts`) is tested for folders, moves and renames that keep links, tabs, templates, embeds, live formatting, offline edits, edits made elsewhere at the same time, deletions elsewhere, and a phone-sized screen. Not supported, or worth knowing:

- **Little merging.** If a note changes somewhere else while you have unsaved edits, you choose a version or keep both. Only a day's note puts both sides together.
- **Offline covers notes that are already open.** Edits wait in the browser and are sent later; opening another note needs the server.
- **Obsidian plugins and their syntax** (Dataview, Tasks queries, block references `^id`) show as plain text.
- **One name, one note.** Slugs are unique across folders, so a second "Reading" becomes `reading-2.md`. Its title stays "Reading".
- **Embeds of web pages** are limited to pictures and videos; other links stay links.

## Data and recovery

Markdown and attachments are durable library content. The search index and embedding cache are rebuildable; chat history, unaccepted suggestions/digests, finds, opens and Telegram deduplication state in `.cabinet/state.sqlite` are not reconstructable exactly from Markdown. Saving a chat answer as a note makes that answer normal library content.

Content ZIPs exclude secrets, state, cache and index. They are useful for portable content/history, not complete backups of sessions, keys or chats. Full backups require a stopped copy of the entire library. Existing destination secrets are preserved during restore, while a fresh destination requires reconfiguration. The current ZIP exporter can include trash/other files in the library outside its explicit exclusions.

Restore needs a writable parent on the same filesystem because it renames the library to a sibling backup. Mount the parent directory in Docker. Run one web server per library and stop it before offline CLI restore or complete filesystem backup. Local MCP stdio clients may share access, but this is not collaborative multi-user storage or a distributed filesystem protocol.

Background jobs (extraction, PDF text, transcription, YouTube transcripts, enrichment) are persisted in `.cabinet/state.sqlite` and resumed on startup, so a crash or reboot mid-job re-runs that job. A job that fails three times is dropped and listed under Settings → jobs; the saved capture stays, and you can retry extraction or paste content by hand. Losing `state.sqlite` loses only the pending queue, not library content.

## Capture, search and AI

- Article extraction works on fetched HTML; it does not execute a website's JavaScript, log in to subscriptions or bypass access controls. Failed extraction keeps the source link and offers manual content.
- PDFs use their existing text layer; scanned pages have no OCR. Thumbnail/rendering support depends on the native image/PDF libraries available in the package.
- YouTube captures get their captions (manual or auto-generated, English first) as a timestamped transcript through `yt-dlp`, which the Docker image bundles. Videos without captions, and other video sites, keep metadata, a playable embed and optional timestamp notes. Cabinet never downloads video and does not transcribe audio from videos.
- Voice transcription is CPU-based in this Docker image, depends on installed binaries/model and may be inaccurate. Audio conversion has a two-minute timeout; Whisper has a fifteen-minute timeout. Missing/failed transcription keeps the audio.
- File uploads and ZIP exports are buffered in memory; large attachments/libraries require enough RAM.
- Keyword search works offline. Meaning search requires embeddings and initially takes time to index a library; its brute-force vector comparison is intended for personal-scale collections.
- Ollama is a separate service; the app does not start it or download its models. The Docker image does not include AI/speech models or GPU configuration. Container connectivity to host Ollama must be configured.
- Enrichment is applied automatically by default (title when the captured one is a placeholder, summary, tags, category, up to three related links), each as a git commit authored `cabinet`. Settings can switch back to suggestions that wait for acceptance. Quality depends on the configured model; small local models write plainer summaries.
- MCP tools can capture and write when invoked. They tell an agent to wait until you ask, but can't make it; the git history shows what it did. Agents cannot write the profile, only suggest edits.
- Source fetches, remote images/video embeds and Telegram use the network. Transcription itself is local; configured hosted AI sends relevant text/context to that provider. “Local-first” does not mean every optional integration is offline.

## Access and operations

Cabinet has one owner, no user roles and no tenant isolation. Local loopback requests with an accepted Host header are trusted. Remote browser access requires a passphrase; HTTP MCP always requires a per-agent token. Device tokens for native clients (iPhone Shortcuts, the Mac app) are limited to capture and reading counts and the legacy project list. Tailscale does not bypass these checks. Some administrative settings can only be changed locally; Docker users bootstrap/change their passphrase through the CLI.

Cabinet serves HTTP without built-in TLS, and the library is not encrypted by the app. Secrets are local files excluded from Git/exports (passphrases, agent tokens and device tokens are stored as hashes); filesystem/account access still matters. This package is intended for a trusted personal computer/private network, not direct public multi-tenant hosting. Port forwarding/reverse proxies do not turn it into a hardened public service.

The launchd template runs after user login, does not prevent sleep and does not rotate logs. Its absolute Node/source paths need regeneration after moving the checkout or removing that Node version. Compose restarts its container, but the host/daemon must remain available. Health checks establish HTTP process availability, not AI readiness or successful remote integration setup.
