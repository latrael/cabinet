import Foundation

struct CaptureProject: Decodable, Identifiable {
    let id: String
    let title: String
}

struct CaptureClient {
    private final class RedirectPolicy: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            completionHandler: @escaping @Sendable (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }

    private struct ProjectPage: Decodable {
        let items: [CaptureProject]
        let total: Int
    }

    private struct Counts: Decodable {
        let counts: [String: Int]
    }

    private struct Detail: Decodable {
        struct Item: Decodable {
            let id: String
        }
        let item: Item
    }

    private struct APIError: Decodable {
        let message: String
    }

    /// The session for native calls: no cookies (the device token is the credential) and
    /// no redirects, so a token never follows a redirect to another host.
    static let defaultSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 45
        return URLSession(configuration: config, delegate: RedirectPolicy(), delegateQueue: nil)
    }()

    let server: URL
    let token: String?
    var session: URLSession = CaptureClient.defaultSession

    func projects() async throws -> [CaptureProject] {
        var projects: [CaptureProject] = []
        repeat {
            let page = try await response(projectsRequest(offset: projects.count), as: ProjectPage.self)
            projects.append(contentsOf: page.items)
            if page.items.isEmpty || projects.count >= page.total { break }
        } while !Task.isCancelled
        return projects
    }

    func inboxCount() async throws -> Int {
        try await response(request(for: "api/counts"), as: Counts.self).counts["inbox", default: 0]
    }

    func save(_ queued: CaptureJob) async throws -> CaptureReceipt {
        let detail = try await response(saveRequest(for: queued), as: Detail.self)
        return CaptureReceipt(id: queued.id, server: server, itemID: detail.item.id)
    }

    /// One page of the project picker: `GET /api/items?type=project&sort=updated`.
    func projectsRequest(offset: Int) -> URLRequest {
        request(for: "api/items", query: [
            .init(name: "type", value: "project"),
            .init(name: "sort", value: "updated"),
            .init(name: "limit", value: "500"),
            .init(name: "offset", value: String(offset)),
        ])
    }

    /// `POST /api/capture` for one queued job: JSON for text and links, multipart for files.
    /// The job id is the `Idempotency-Key`, so a retry after a lost response can't save twice.
    func saveRequest(for job: CaptureJob, boundary: String = "cabinet-\(UUID().uuidString)") throws -> URLRequest {
        var request = request(for: "api/capture")
        request.httpMethod = "POST"
        request.setValue(job.id.uuidString.lowercased(), forHTTPHeaderField: "Idempotency-Key")
        var fields: [String: String] = ["via": "device"]
        fields["why"] = job.why
        fields["projectId"] = job.projectID
        switch job.input {
        case .text(let text):
            fields["text"] = text
            try setJSON(fields, on: &request)
        case .link(let url):
            fields["url"] = url.absoluteString
            try setJSON(fields, on: &request)
        case .file(let file):
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            var body = Data()
            for (key, value) in fields.sorted(by: { $0.key < $1.key }) {
                body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n".utf8))
            }
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(Self.headerSafe(file.name))\"\r\nContent-Type: \(Self.headerSafe(file.mime))\r\n\r\n".utf8))
            body.append(file.data)
            body.append(Data("\r\n--\(boundary)--\r\n".utf8))
            request.httpBody = body
        }
        return request
    }

    /// Keeps a value from breaking out of its quoted multipart header.
    static func headerSafe(_ value: String) -> String {
        value.replacingOccurrences(of: "\"", with: "'")
            .replacingOccurrences(of: "\\", with: "_")
            .components(separatedBy: .controlCharacters).joined()
    }

    static func isLoopback(_ server: URL) -> Bool {
        ["localhost", "127.0.0.1", "::1", "[::1]"].contains(server.host()?.lowercased() ?? "")
    }

    private func setJSON(_ fields: [String: String], on request: inout URLRequest) throws {
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        request.httpBody = try encoder.encode(fields)
    }

    /// Native requests carry no `Origin`, so they pass the server's CSRF check. A loopback
    /// server trusts this Mac and needs no token; any other server gets the device token.
    private func request(for path: String, query: [URLQueryItem] = []) -> URLRequest {
        let url = server.appending(path: path)
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var request = URLRequest(url: components.url!)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token, !Self.isLoopback(server) { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return request
    }

    private func response<T: Decodable>(_ request: URLRequest, as type: T.Type) async throws -> T {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw CaptureError.serverUnavailable }
        switch http.statusCode {
        case 200..<300:
            do { return try JSONDecoder().decode(type, from: data) }
            // A 2xx that isn't Cabinet's JSON (a proxy page, an older server): try again later.
            catch { throw CaptureError.serverUnavailable }
        case 401, 403: throw CaptureError.authorization
        case 408, 425, 429, 500...599: throw CaptureError.serverUnavailable
        default:
            let message = try? JSONDecoder().decode(APIError.self, from: data).message
            throw CaptureError.rejected(message ?? "Cabinet returned HTTP \(http.statusCode).")
        }
    }
}
