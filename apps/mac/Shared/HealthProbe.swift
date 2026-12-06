import Foundation

/// Checks whether a URL is a Cabinet server by calling `GET /api/health`, which the
/// server answers without authentication: `{ "ok": true, "version": "0.1.0" }`.
enum HealthProbe {
    enum Result: Equatable {
        case cabinet(version: String?)
        case notCabinet(String)
        case unreachable(String)

        var isCabinet: Bool {
            if case .cabinet = self { return true }
            return false
        }

        var message: String? {
            switch self {
            case .cabinet: return nil
            case .notCabinet(let m), .unreachable(let m): return m
            }
        }
    }

    private struct Health: Decodable {
        let ok: Bool
        let version: String?
    }

    static func healthURL(for server: URL) -> URL {
        server.appendingPathComponent("api").appendingPathComponent("health")
    }

    static func probe(_ server: URL, timeout: TimeInterval = 4, session: URLSession = .shared) async -> Result {
        var request = URLRequest(url: healthURL(for: server), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await session.data(for: request)
            return interpret(data: data, response: response)
        } catch {
            return .unreachable(error.localizedDescription)
        }
    }

    static func interpret(data: Data, response: URLResponse) -> Result {
        guard let http = response as? HTTPURLResponse else {
            return .notCabinet("Unexpected response.")
        }
        guard http.statusCode == 200 else {
            return .notCabinet("The server answered with HTTP \(http.statusCode).")
        }
        guard let health = try? JSONDecoder().decode(Health.self, from: data), health.ok else {
            return .notCabinet("That address answers, but it doesn't look like a Cabinet server.")
        }
        return .cabinet(version: health.version)
    }

    /// Probes the candidate ports on this Mac and returns the first Cabinet server found.
    static func findLocalServer(ports: [Int] = ServerAddress.localCandidatePorts) async -> (url: URL, version: String?)? {
        await withTaskGroup(of: (Int, URL, String?)?.self) { group in
            for (index, port) in ports.enumerated() {
                group.addTask {
                    let url = ServerAddress.local(port: port)
                    if case .cabinet(let version) = await probe(url, timeout: 1.5) {
                        return (index, url, version)
                    }
                    return nil
                }
            }
            var best: (Int, URL, String?)?
            for await hit in group {
                guard let hit else { continue }
                if best == nil || hit.0 < best!.0 { best = hit }
            }
            return best.map { ($0.1, $0.2) }
        }
    }
}
