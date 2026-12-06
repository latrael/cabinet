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

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 45
        return URLSession(configuration: config, delegate: RedirectPolicy(), delegateQueue: nil)
    }()

    let server: URL
    let token: String?

    func projects() async throws -> [CaptureProject] {
        var projects: [CaptureProject] = []
        repeat {
            let request = request(for: "api/items", query: [
                .init(name: "type", value: "project"),
                .init(name: "sort", value: "updated"),
                .init(name: "limit", value: "500"),
                .init(name: "offset", value: String(projects.count)),
            ])
            let page = try await response(request, as: ProjectPage.self)
            projects.append(contentsOf: page.items)
            if page.items.isEmpty || projects.count >= page.total { break }
        } while !Task.isCancelled
        return projects
    }

    func inboxCount() async throws -> Int {
        try await response(request(for: "api/counts"), as: Counts.self).counts["inbox", default: 0]
    }

    func save(_ queued: CaptureJob) async throws -> CaptureReceipt {
        var request = request(for: "api/capture")
        request.httpMethod = "POST"
        request.setValue(queued.id.uuidString, forHTTPHeaderField: "Idempotency-Key")
        var fields: [String: String] = ["via": "device"]
        fields["why"] = queued.why
        fields["projectId"] = queued.projectID
        switch queued.input {
        case .text(let text):
            fields["text"] = text
            try setJSON(fields, on: &request)
        case .link(let url):
            fields["url"] = url.absoluteString
            try setJSON(fields, on: &request)
        case .file(let file):
            let boundary = "cabinet-\(UUID().uuidString)"
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            var body = Data()
            for (key, value) in fields {
                body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n".utf8))
            }
            let filename = file.name.replacingOccurrences(of: "\"", with: "'")
                .replacingOccurrences(of: "\\", with: "_")
                .components(separatedBy: .controlCharacters).joined()
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: \(file.mime)\r\n\r\n".utf8))
            body.append(file.data)
            body.append(Data("\r\n--\(boundary)--\r\n".utf8))
            request.httpBody = body
        }
        let detail = try await response(request, as: Detail.self)
        return CaptureReceipt(id: queued.id, server: server, itemID: detail.item.id)
    }

    private func setJSON(_ fields: [String: String], on request: inout URLRequest) throws {
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(fields)
    }

    private func request(for path: String, query: [URLQueryItem] = []) -> URLRequest {
        let url = server.appending(path: path)
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var request = URLRequest(url: components.url!)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let local = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(server.host() ?? "")
        if let token, !local { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return request
    }

    private func response<T: Decodable>(_ request: URLRequest, as type: T.Type) async throws -> T {
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw CaptureError.serverUnavailable }
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(type, from: data)
        case 401, 403: throw CaptureError.authorization
        case 408, 425, 429, 500...599: throw CaptureError.serverUnavailable
        default:
            let message = try? JSONDecoder().decode(APIError.self, from: data).message
            throw CaptureError.rejected(message ?? "Cabinet returned HTTP \(http.statusCode).")
        }
    }
}
