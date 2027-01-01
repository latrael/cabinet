# Cabinet for Mac

A thin native window around Cabinet's web UI. The app is a SwiftUI shell with one
`WKWebView` that loads the UI from a Cabinet server: the one on this Mac or one on
another machine over the LAN or Tailscale. The UI is never bundled, so the app can't
fall out of step with the server.

## Requirements

- macOS 14 or later to run it.
- Xcode 16 or later to build it (the project uses folder-synced groups, so files you add
  to `Cabinet/`, `Shared/` or `CabinetTests/` are picked up without editing the project).
- A Cabinet server on your Mac or network. To manage a local server in the app, prepare a
  Cabinet checkout with `pnpm install` and `pnpm build` and install Node.js 24.12 or later.

## Build and run

```sh
cd apps/mac

# Debug build
xcodebuild -project Cabinet.xcodeproj -scheme Cabinet -configuration Debug \
  -derivedDataPath build/DerivedData build
open build/DerivedData/Build/Products/Debug/Cabinet.app

# Unit tests (URL handling, link policy, health probe, Keychain and defaults storage,
# capture requests and the offline capture queue)
xcodebuild test -project Cabinet.xcodeproj -scheme Cabinet -derivedDataPath build/DerivedData

# Release build packed as build/Cabinet-<version>.dmg
./scripts/build-dmg.sh
```

Or open `Cabinet.xcodeproj` in Xcode and press ⌘R. Local builds are ad-hoc signed
("Sign to Run Locally"), so no Apple developer account is needed.

The app version comes from `MARKETING_VERSION` in the project (kept in step with the
root `package.json`).

## What it does

| | |
| --- | --- |
| **Choosing a server** | On first launch the app looks for a server on this Mac (ports 4747–4750, then 5173 for the Vite dev server) by calling `GET /api/health`, or takes an address such as `mac-mini.tailnet.ts.net:4747`. The choice is kept in `UserDefaults`. **Cabinet → Change Server…** brings the picker back. |
| **Signing in** | Remote servers show their passphrase page in the web view. The session cookie (30 days) lives in the default persistent `WKWebsiteDataStore`, so it survives relaunches. |
| **Device token** | **Cabinet → App Settings…** (⌥⌘,) has a field for the device token from #17. It is stored in the Keychain per server origin (`DeviceTokenStore`), and used for native capture. When both targets are provisioned for sharing, the Share extension uses the same server and token. |
| **Window** | No title bar: the page fills the window, with a minimum size of 720×520, and the three window buttons sit in the middle of the page's 42px top bar (`WindowChrome`). The page says where the window can be dragged (see below). On the native screens, on sign-in and with older servers a 28pt strip along the top edge drags it. |
| **Detecting the app** | The web view's user agent ends in `CabinetMac/<version>`. The web UI (`apps/web/src/lib/platform.ts`) then adds `cabinet-mac` to `<html>` and installs `window.cabinetMac`. |
| **Menu shortcuts** | ⌘N New Capture, ⇧⌘N New Note, ⌘T New Tab, ⌘W Close Tab (the window when there is nothing to close), ⌘F Find, ⌘K Search, ⇧⌘H Home, ⇧⌘T Today, ⌘\ Toggle Sidebar and ⌘, Settings are forwarded to the page through `window.cabinetMac.command(…)`. Older servers that don't know a command get a synthetic key press or a plain navigation. Also: ⌘[ / ⌘] and two-finger swipes for back and forward, ⌘R Reload, ⌘0 / ⌘+ / ⌘- page zoom. |
| **Links** | Pages on the connected server stay in the app. Other sites (and `target=_blank` links to them) open in the default browser. `mailto:` and other schemes go to their apps. Embeds in iframes load in place. |
| **Files** | File inputs use the open panel. Downloads (exports, attachments) go to `~/Downloads`. `alert`/`confirm`/`prompt` show native sheets. |
| **Server down** | If `/api/health` or a page load fails, a native screen offers **Retry** and **Change Server…** in place of a blank web view. |

Pinch gestures go to the page (`allowsMagnification` is off), so the project board can
handle trackpad zoom itself.

### Notes for the web UI

- The page marks the empty parts of its top bar with `data-drag-window`. A mouse down there posts
  `drag` to the `cabinetDrag` message handler, and a double-click posts `double-click`, which does
  what System Settings says for title bars. Buttons, tabs, links and fields keep their clicks.
  The page posts `ready` when its top bar is there and `gone` when it isn't: until then the native
  strip covers the top 28pt.
- `html.cabinet-drag` is set when the app has that handler. Without it (`html.cabinet-mac` alone,
  an older app) keep the top 28px clear of controls.
- The app calls `window.cabinetMac.window({ fullScreen, zoom })`. In full screen the page gets
  `html.cabinet-full-screen` and needs no room for the window buttons; `--app-zoom` keeps that
  room the same size on screen at any page zoom.
- Web-only chrome, such as a future "install this app" banner, should be hidden under
  `html.cabinet-mac`.

## Layout

```
apps/mac/
  Cabinet.xcodeproj      Project and shared "Cabinet" scheme
  Cabinet/               App target: SwiftUI scenes, web view controller, screens
  Shared/                Code that later targets reuse (server address, health probe,
                         link policy, ServerStore, DeviceTokenStore, WebCommand)
  CabinetTests/          Unit tests, compiled against Shared/
  ShareExtension/        System Share extension
  LocalServerHelper/     Background app for managing the app’s launchd job
  Config/                Info.plist additions (ATS, local network) and entitlements
  scripts/build-dmg.sh   Release build and .dmg
```

## Quick capture

Press ⌥⌘Space while Cabinet is running to open the capture panel. Paste text or a URL, or drop files onto the panel. Add why you saved it and choose a project if you want to file it. Press Return to save or Escape to close. Change the shortcut in **App Settings → Quick capture**.

The menu bar icon shows your Inbox count. Click to capture. Right-click or Control-click to open Cabinet or retry queued captures. You can also drop files or URLs on the menu bar or Dock icon to send them straight to the Inbox. To save selected text, choose **Services → Save to Cabinet**, which opens the panel so you can add why. Closing the window leaves Cabinet running, so the shortcut, menu bar item and retries keep working. Quit with ⌘Q.

Every capture is written to an outbox on disk before it is sent (`CaptureQueue`). When the server can't be reached, is busy (5xx, 429) or needs a device token (401/403), the capture stays queued. Cabinet retries every 15 seconds while it runs, including after a relaunch. Each capture has its own `Idempotency-Key`, so a retry never saves the same thing twice. If the server refuses a capture with any other 4xx, such as a deleted project, retrying wouldn't help. The panel keeps what you typed and shows the reason, and a capture that fails in the background is reported in a notification. A saved capture's notification has an **Open** button that opens the item.

Requests go to `POST /api/capture` (JSON, or multipart for files) and `GET /api/items?type=project&sort=updated`. They carry no `Origin` header, so they pass the CSRF check. A loopback server gets no token. Any other server gets `Authorization: Bearer <device token>` from the Keychain.

### Share from another app

For Safari, Finder and Photos, **Share → Cabinet** opens the same form as the panel. The Share extension (`ShareExtension/`, target `CabinetShare`) is built and embedded in every build. It reads the app's server, device token and outbox through an App Group. Ad-hoc builds, including CI builds, have no App Group, so the extension shows "The share extension needs a build with App Group access." The capture panel, shortcut, drops and Services work without one.

To set up the App Group (needs an Apple Developer account):

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list/applicationGroup), register an App Group such as `group.io.github.latrael.cabinet`. The identifier must start with `group.`.
2. Register the App IDs `io.github.latrael.Cabinet` and `io.github.latrael.Cabinet.Share`. Turn on **App Groups** for both and assign the group from step 1.
3. Create a provisioning profile for each App ID. Use **Developer ID** for a build you'll distribute, or **macOS App Development** to try it on your own Mac. Download both profiles and double-click each one to install it. Note their names.
4. Build with the matching certificate in your keychain:

   ```sh
   SIGNING_IDENTITY="Developer ID Application: Name (TEAMID)" DEVELOPMENT_TEAM=TEAMID \
   CABINET_SHARE_GROUP=group.io.github.latrael.cabinet \
   CABINET_APP_PROFILE="Cabinet App" CABINET_SHARE_PROFILE="Cabinet Share" \
     ./scripts/build-dmg.sh
   ```

   The script switches both targets to `Config/*Shared.entitlements`, which add the group. It also writes the group into each `Info.plist` as `CabinetShareGroup`.
5. Install the app in `/Applications` and open it. Choose the server and save the device token in **App Settings**. On first launch the app copies a server and token saved by an ad-hoc build into the group.
6. If **Cabinet** is missing from the share sheet, turn it on in **System Settings → General → Login Items & Extensions → Sharing**. On older macOS it is under **Privacy & Security → Extensions → Share Menu**.
7. Check it: in Safari, choose **Share → Cabinet**. The project picker should list your projects, which shows the extension can read the server and token. Save a capture and confirm it reaches the Inbox. Then stop the server, share again and get "Queued for Cabinet". Start the server, and Cabinet sends the queued capture within about 15 seconds.

## Manage a local server

Open **Cabinet → App Settings → Local Server**. Choose the library folder, port, prepared Cabinet checkout, and Node executable. Click **Start**, then **Use This Server** to connect the window. Use **Restart** after updating the checkout or rebuilding the web UI. The status checks both the managed process and Cabinet’s health endpoint.

**Start at login** installs a launch agent for the current Mac user. **Stop** stops the current process. Turn off **Start at login** to remove that login job. The app manages its own loopback-only server and leaves separately started Cabinet servers alone. **Open Library in Finder** shows the library folder and **Show Logs** opens `~/Library/Logs/Cabinet`.

A packaging prototype for Apple silicon ran the relocated Node runtime with Cabinet’s production dependencies and built web UI. It served the UI, queried the SQLite index, and generated a thumbnail. The compressed payload was about 91 MB. The prototype did not include optional local model and transcription tools. A bundled release still needs per-architecture packaging and signing of the runtime and native image and PDF libraries.

## Debugging

- Debug builds make the web view inspectable: Safari → Develop → *your Mac* → Cabinet.
- `open Cabinet.app --args -serverURL http://localhost:4748` overrides the saved server
  for one launch.
- `open Cabinet.app --args -CabinetDebugSnapshot 6 [-CabinetDebugCommand palette]`
  (Debug only) writes `window.png`, `web.png` and `debug.txt` (user agent, `<html>`
  class, bridge, where the window buttons are) to `~/Library/Containers/io.github.latrael.Cabinet/Data/tmp/` after 6
  seconds. This lets you check screens from a script without Screen Recording permission.
  `-CabinetDebugClick 300,20` clicks at a point of the window first.
- To reset the app: `defaults delete io.github.latrael.Cabinet` (or delete its container)
  and clear website data in `~/Library/Containers/io.github.latrael.Cabinet`.

## CI, signing and notarization

`.github/workflows/mac.yml` runs on `macos-latest` when `apps/mac/**` changes. It runs the
unit tests, builds the Release app and uploads `Cabinet-<version>.dmg` as an artifact.

Without secrets, the .dmg is ad-hoc signed. It runs on the Mac that built it. On other
Macs, Gatekeeper blocks it until you right-click → Open, or run
`xattr -dr com.apple.quarantine /Applications/Cabinet.app`.

To get a signed, notarized .dmg, add these repository secrets. Each step is skipped
while its secrets are missing:

| Secret | What it is |
| --- | --- |
| `MACOS_CERTIFICATE_P12` | A **Developer ID Application** certificate and private key exported as .p12, base64-encoded (`base64 -i cert.p12 \| pbcopy`). |
| `MACOS_CERTIFICATE_PASSWORD` | The password of that .p12. |
| `MACOS_SIGNING_IDENTITY` | The identity name, e.g. `Developer ID Application: Jane Doe (ABCDE12345)`. |
| `APPLE_TEAM_ID` | The 10-character team ID. |
| `APPLE_ID` | The Apple ID email used for notarization. |
| `APPLE_APP_PASSWORD` | An app-specific password for that Apple ID (appleid.apple.com → Sign-In and Security). |

With the first four set, the app and .dmg are signed with hardened runtime and a secure
timestamp. With all six set, the .dmg is also notarized with `notarytool` and stapled.
Auto-update (Sparkle) is not set up yet.
