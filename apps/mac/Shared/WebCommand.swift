import Foundation

/// Menu commands forwarded to the web UI.
///
/// The web UI installs `window.cabinetMac.command(name)` when it sees the `CabinetMac/`
/// user agent (apps/web/src/lib/platform.ts). Servers older than that bridge get a
/// fallback: a synthetic ⌘K keydown for the palette, or a plain navigation.
enum WebCommand: String, CaseIterable {
    case capture
    case newNote = "new-note"
    case closeTab = "close-tab"
    case palette
    case search
    case settings

    /// User agent token the web UI looks for. Kept in one place so both sides agree.
    static let userAgentProduct = "CabinetMac"

    private var fallback: String {
        switch self {
        case .capture:
            return "location.assign('/');"
        case .newNote:
            return "location.assign('/notes?new=1');"
        case .closeTab:
            return ""
        case .palette:
            return "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }));"
        case .search:
            return "location.assign('/search');"
        case .settings:
            return "location.assign('/settings');"
        }
    }

    /// JavaScript to run with `evaluateJavaScript`. Evaluates to true when the bridge handled it.
    /// Closing a tab counts only when a tab was closed: the page answers true, and older servers don't.
    var script: String {
        let run = "bridge.command('\(rawValue)')"
        let handled = self == .closeTab ? "return \(run) === true;" : "\(run); return true;"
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
