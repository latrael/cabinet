import Foundation

/// Decides where a navigation in the web view should go: stay in the app, or open in
/// the default browser (or the app registered for `mailto:` and friends).
enum LinkPolicy {
    enum Decision: Equatable {
        case allow
        case openExternally
    }

    /// - Parameters:
    ///   - url: the URL being navigated to.
    ///   - server: the Cabinet server origin the app is connected to.
    ///   - isMainFrame: false for iframes (YouTube embeds and the like), which load in place.
    static func decide(url: URL, server: URL, isMainFrame: Bool) -> Decision {
        let scheme = url.scheme?.lowercased() ?? ""
        switch scheme {
        case "about", "blob", "data", "javascript":
            return .allow
        case "http", "https":
            if ServerAddress.isSameOrigin(url, server) { return .allow }
            return isMainFrame ? .openExternally : .allow
        default:
            // mailto:, tel:, obsidian:, … belong to other apps.
            return .openExternally
        }
    }
}
