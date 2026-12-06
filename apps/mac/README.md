# Cabinet for Mac

A thin native window around Cabinet's web UI. The app is a SwiftUI shell with one
`WKWebView` that loads the UI from a Cabinet server: the one on this Mac or one on
another machine over the LAN or Tailscale. The UI is never bundled, so the app can't
fall out of step with the server.

## Requirements

- macOS 14 or later to run it.
- Xcode 16 or later to build it (the project uses folder-synced groups, so files you add
  to `Cabinet/`, `Shared/` or `CabinetTests/` are picked up without editing the project).
- A running Cabinet server (`pnpm start` from the repo root, default
  `http://localhost:4747`).

## Build and run

```sh
cd apps/mac

# Debug build
xcodebuild -project Cabinet.xcodeproj -scheme Cabinet -configuration Debug \
  -derivedDataPath build/DerivedData build
open build/DerivedData/Build/Products/Debug/Cabinet.app

# Unit tests (URL handling, link policy, health probe, Keychain and defaults storage)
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
| **Device token** | **Cabinet → App Settings…** (⌥⌘,) has a field for the device token from #17. It is stored in the Keychain per server origin (`DeviceTokenStore`), ready for native calls from quick capture and the share extension. Nothing sends it yet. |
| **Window** | Hidden title bar with full-size content, a minimum size of 720×520, and a 28pt drag strip along the top edge. |
| **Detecting the app** | The web view's user agent ends in `CabinetMac/<version>`. The web UI (`apps/web/src/lib/platform.ts`) then adds `cabinet-mac` to `<html>` and installs `window.cabinetMac`. |
| **Menu shortcuts** | ⌘N New Capture, ⌘K Command Palette, ⌘F Search, ⌘, Settings are forwarded to the page through `window.cabinetMac.command(…)`. Older servers without the bridge get a synthetic ⌘K or a plain navigation. Also: ⌘[ / ⌘] and two-finger swipes for back and forward, ⇧⌘H Home, ⌘R Reload, ⌘0 / ⌘+ / ⌘- page zoom. |
| **Links** | Pages on the connected server stay in the app. Other sites (and `target=_blank` links to them) open in the default browser. `mailto:` and other schemes go to their apps. Embeds in iframes load in place. |
| **Files** | File inputs use the open panel. Downloads (exports, attachments) go to `~/Downloads`. `alert`/`confirm`/`prompt` show native sheets. |
| **Server down** | If `/api/health` or a page load fails, a native screen offers **Retry** and **Change Server…** in place of a blank web view. |

Pinch gestures go to the page (`allowsMagnification` is off), so the project board can
handle trackpad zoom itself.

### Notes for the web UI

- Under `html.cabinet-mac`, keep the top 28px clear of controls. The traffic lights sit
  at the top left and the native drag strip covers that band.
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
  Config/                Info.plist additions (ATS, local network) and entitlements
  scripts/build-dmg.sh   Release build and .dmg
```

Planned targets slot in next to these:

- **Quick capture / share extension (#19):** add the target with its own folder, add
  `Shared/` to its synced groups, and give both targets an App Group. Then build
  `ServerStore(defaults: UserDefaults(suiteName: "<TEAMID>.group.…"))` and
  `DeviceTokenStore(accessGroup: "<TEAMID>.…")` so the extension sees the same server
  and token. That needs a real development team (App Groups don't work with ad-hoc signing).
- **Server management (#20):** native code can live in `Cabinet/` or a new folder. The
  app is sandboxed today (network client, user-selected files, Downloads), so starting a
  server process will need its own helper or a sandbox exception.

## Debugging

- Debug builds make the web view inspectable: Safari → Develop → *your Mac* → Cabinet.
- `open Cabinet.app --args -serverURL http://localhost:4748` overrides the saved server
  for one launch.
- `open Cabinet.app --args -CabinetDebugSnapshot 6 [-CabinetDebugCommand palette]`
  (Debug only) writes `window.png`, `web.png` and `debug.txt` (user agent, `<html>`
  class, bridge) to `~/Library/Containers/io.github.latrael.Cabinet/Data/tmp/` after 6
  seconds. This lets you check screens from a script without Screen Recording permission.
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
