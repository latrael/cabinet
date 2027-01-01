import Foundation

/// Menu commands forwarded to the web UI.
///
/// The web UI installs `window.cabinetMac.command(name)` when it sees the `CabinetMac/`
/// user agent (apps/web/src/lib/platform.ts). Servers older than that bridge, or than a
/// command, get a fallback: a synthetic keydown, or a plain navigation.
enum WebCommand: String, CaseIterable {
    case capture
    case newNote = "new-note"
    case closeTab = "close-tab"
    case palette
    case search
    case settings
    case home
    case today
    case newTab = "new-tab"
    case toggleSidebar = "toggle-sidebar"

    /// User agent token the web UI looks for. Kept in one place so both sides agree.
    static let userAgentProduct = "CabinetMac"
    /// The script message handler the page's top bar asks to drag the window.
    static let dragHandler = "cabinetDrag"

    /// These answer true when they did something. An older page doesn't know them, and closing a tab
    /// counts only when there was one to close.
    private var answers: Bool {
        switch self {
        case .closeTab, .home, .today, .newTab, .toggleSidebar: true
        default: false
        }
    }

    private static func press(_ key: String) -> String {
        "document.dispatchEvent(new KeyboardEvent('keydown', { key: '\(key)', metaKey: true, bubbles: true, cancelable: true }));"
    }

    private var fallback: String {
        switch self {
        case .capture:
            return "location.assign('/');"
        case .newNote:
            return "location.assign('/notes?new=1');"
        case .closeTab:
            return ""
        case .palette, .newTab:
            return Self.press("k")
        case .toggleSidebar:
            return Self.press("\\\\")
        case .search:
            return "location.assign('/search');"
        case .settings:
            return "location.assign('/settings');"
        case .home:
            return "location.assign('/');"
        case .today:
            return "location.assign('/today');"
        }
    }

    /// JavaScript to run with `evaluateJavaScript`. Evaluates to true when the bridge handled it.
    var script: String {
        let run = "bridge.command('\(rawValue)')"
        let handled = answers ? "if (\(run) === true) return true;" : "\(run); return true;"
        return """
        (function () {
          var bridge = window.cabinetMac;
          if (bridge && typeof bridge.command === 'function') { \(handled) }
          \(fallback)
          return false;
        })();
        """
    }
}
