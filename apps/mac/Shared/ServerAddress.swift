import Foundation

/// Helpers for the Cabinet server's base URL (an origin such as `http://localhost:4747`).
///
/// Lives in `Shared/` so later targets (quick capture, the share extension) can reuse it.
enum ServerAddress {
    /// The port `cabinet start` listens on unless `--port` / `CABINET_PORT` says otherwise.
    static let defaultPort = 4747

    /// Ports probed on this Mac, in order: the server default, a few neighbours
    /// (a second library or `--port`), then the Vite dev server, which proxies `/api`.
    static let localCandidatePorts = [4747, 4748, 4749, 4750, 5173]

    static func local(port: Int) -> URL {
        URL(string: "http://localhost:\(port)")!
    }

    /// Turns what someone typed ("mac-mini:4747", "https://cabinet.example.ts.net/",
    /// "192.168.1.20") into a bare origin URL. Returns nil when there is no usable host.
    static func normalize(_ input: String) -> URL? {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains("://") {
            // Self-hosted servers are nearly always plain http on a LAN or tailnet.
            text = "http://" + text
        }
        guard var parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parts.host, !host.isEmpty, !host.contains(" ")
        else { return nil }
        parts.scheme = scheme
        parts.host = host.lowercased()
        parts.path = ""
        parts.query = nil
        parts.fragment = nil
        parts.user = nil
        parts.password = nil
        return parts.url
    }

    /// A stable string for an origin, used as the Keychain account and for display.
    static func originString(_ url: URL) -> String {
        let scheme = url.scheme?.lowercased() ?? "http"
        let host = url.host?.lowercased() ?? ""
        let port = url.port.map { ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(port)"
    }

    /// Host and (non-default) port, for labels such as "localhost:4747".
    static func displayName(_ url: URL) -> String {
        let host = url.host ?? url.absoluteString
        return url.port.map { "\(host):\($0)" } ?? host
    }

    static func isSameOrigin(_ a: URL, _ b: URL) -> Bool {
        guard let sa = a.scheme?.lowercased(), let sb = b.scheme?.lowercased(),
              let ha = a.host?.lowercased(), let hb = b.host?.lowercased()
        else { return false }
        return sa == sb && ha == hb && effectivePort(a) == effectivePort(b)
    }

    private static func effectivePort(_ url: URL) -> Int? {
        if let port = url.port { return port }
        switch url.scheme?.lowercased() {
        case "http": return 80
        case "https": return 443
        default: return nil
        }
    }
}
