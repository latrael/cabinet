import XCTest

final class CaptureRequestTests: XCTestCase {
    private let remote = URL(string: "http://mac-mini:4747")!
    private let id = UUID(uuidString: "6F1E2D3C-4B5A-4978-8695-A4B3C2D1E0F9")!

    private func job(_ input: CaptureInput, server: URL? = nil, why: String? = nil, projectID: String? = nil) -> CaptureJob {
        CaptureJob(id: id, server: server ?? remote, input: input, why: why, projectID: projectID)
    }

    private func json(_ request: URLRequest) throws -> [String: String] {
        try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.httpBody))
    }

    func testTextCaptureIsJSONWithContextAndToken() throws {
        let client = CaptureClient(server: remote, token: "secret")
        let request = try client.saveRequest(for: job(.text("A thought"), why: "For the essay", projectID: "garden"))
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "http://mac-mini:4747/api/capture")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/json")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer secret")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Idempotency-Key"), "6f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9")
        // The server's CSRF check rejects cross-origin mutations; native calls send no Origin.
        XCTAssertNil(request.value(forHTTPHeaderField: "Origin"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        XCTAssertEqual(try json(request), ["text": "A thought", "why": "For the essay", "projectId": "garden", "via": "device"])
    }

    func testLinkCaptureOmitsEmptyFields() throws {
        let request = try CaptureClient(server: remote, token: nil)
            .saveRequest(for: job(.link(URL(string: "https://example.com/a?b=1")!)))
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(try json(request), ["url": "https://example.com/a?b=1", "via": "device"])
    }

    func testLoopbackServersGetNoToken() throws {
        for address in ["http://localhost:4747", "http://127.0.0.1:4747", "http://[::1]:4747", "http://LOCALHOST:4747"] {
            let request = try CaptureClient(server: URL(string: address)!, token: "secret").saveRequest(for: job(.text("x")))
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"), address)
        }
        XCTAssertFalse(CaptureClient.isLoopback(URL(string: "http://localhost.example.com")!))
    }

    func testFileCaptureIsMultipart() throws {
        let file = CaptureFile(name: "Notes \"draft\"\\v1\n.txt", mime: "text/plain", data: Data("hello".utf8))
        let request = try CaptureClient(server: remote, token: "secret")
            .saveRequest(for: job(.file(file), why: "Reference", projectID: "garden"), boundary: "BOUNDARY")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "multipart/form-data; boundary=BOUNDARY")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer secret")
        let body = try XCTUnwrap(String(data: XCTUnwrap(request.httpBody), encoding: .utf8))
        let expected = [
            "--BOUNDARY\r\nContent-Disposition: form-data; name=\"projectId\"\r\n\r\ngarden\r\n",
            "--BOUNDARY\r\nContent-Disposition: form-data; name=\"via\"\r\n\r\ndevice\r\n",
            "--BOUNDARY\r\nContent-Disposition: form-data; name=\"why\"\r\n\r\nReference\r\n",
            "--BOUNDARY\r\nContent-Disposition: form-data; name=\"file\"; filename=\"Notes 'draft'_v1.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n",
            "--BOUNDARY--\r\n",
        ].joined()
        XCTAssertEqual(body, expected)
    }

    func testProjectPickerQuery() throws {
        let request = CaptureClient(server: remote, token: "secret").projectsRequest(offset: 500)
        XCTAssertEqual(request.httpMethod, "GET")
        let components = try XCTUnwrap(request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) })
        XCTAssertEqual(components.path, "/api/items")
        let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        XCTAssertEqual(query, ["type": "project", "sort": "updated", "limit": "500", "offset": "500"])
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer secret")
    }

    func testPastedTextBecomesLinkOrText() {
        guard case .link(let url)? = CaptureInput.fromText("  https://example.com/x \n") else { return XCTFail("expected a link") }
        XCTAssertEqual(url.absoluteString, "https://example.com/x")
        guard case .text(let text)? = CaptureInput.fromText("see https://example.com/x") else { return XCTFail("expected text") }
        XCTAssertEqual(text, "see https://example.com/x")
        guard case .text? = CaptureInput.fromText("file:///etc/hosts") else { return XCTFail("only web links are links") }
        XCTAssertNil(CaptureInput.fromText("  \n "))
    }
}

/// Answers the queue's requests in-process, in place of a Cabinet server.
private final class StubServer: URLProtocol {
    typealias Handler = (URLRequest) throws -> (Int, Data)

    private static let lock = NSLock()
    private static var _handler: Handler?
    private static var _requests: [URLRequest] = []

    static func respond(_ handler: @escaping Handler) {
        lock.withLock { _handler = handler; _requests = [] }
    }

    static var requests: [URLRequest] { lock.withLock { _requests } }

    static var session: URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubServer.self]
        return URLSession(configuration: config)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let handler = Self.lock.withLock { () -> Handler? in
            Self._requests.append(request)
            return Self._handler
        }
        do {
            guard let handler else { throw URLError(.cannotConnectToHost) }
            let (status, data) = try handler(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

final class CaptureQueueTests: XCTestCase {
    private let server = URL(string: "http://localhost:4747")!
    private var folder: URL!

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "CabinetQueueTests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: folder)
        StubServer.respond { _ in throw URLError(.cannotConnectToHost) }
    }

    /// A fresh queue on the same folder, as after a relaunch or from the Share extension.
    private func makeQueue() -> CaptureQueue {
        CaptureQueue(folder: folder, tokens: DeviceTokenStore(service: "io.github.latrael.CabinetTests.\(UUID().uuidString)"), session: StubServer.session)
    }

    private func saved(_ id: String) -> (Int, Data) {
        (201, Data(#"{"item":{"id":"\#(id)","type":"note"},"duplicate":false}"#.utf8))
    }

    private var leftovers: [String] {
        (try? FileManager.default.subpathsOfDirectory(atPath: folder.path(percentEncoded: false))) ?? []
    }

    func testSavesAndKeepsReceiptUntilAcknowledged() async throws {
        StubServer.respond { [unowned self] _ in saved("a-thought") }
        let queue = makeQueue()
        let delivery = try await queue.capture([.text("A thought")], server: server, why: "Because", projectID: nil)
        XCTAssertEqual(delivery.receipts.map(\.itemID), ["a-thought"])
        XCTAssertEqual(delivery.pending, 0)
        XCTAssertEqual(delivery.failed, 0)
        XCTAssertNil(delivery.message)
        XCTAssertEqual(delivery.receipts.first?.itemURL.absoluteString, "http://localhost:4747/item/a-thought")
        XCTAssertEqual(StubServer.requests.count, 1)
        XCTAssertEqual(StubServer.requests.first?.url?.path(), "/api/capture")

        XCTAssertEqual(queue.pendingCount, 0)
        let receipts = makeQueue().receipts()
        XCTAssertEqual(receipts.map(\.itemID), ["a-thought"])
        queue.acknowledge(Set(receipts.map(\.id)))
        XCTAssertTrue(makeQueue().receipts().isEmpty)
        XCTAssertEqual(leftovers, [])
    }

    func testQueuesWhileOfflineAndSendsWhenServerIsBack() async throws {
        StubServer.respond { _ in throw URLError(.cannotConnectToHost) }
        let delivery = try await makeQueue().capture([.text("One"), .link(URL(string: "https://example.com")!)], server: server, why: nil, projectID: "garden")
        XCTAssertTrue(delivery.receipts.isEmpty)
        XCTAssertEqual(delivery.pending, 2)
        XCTAssertNil(delivery.message, "being offline is expected, not an error")
        XCTAssertFalse(delivery.onlyFailures)
        // After the first connection failure the rest of that server's jobs wait.
        XCTAssertEqual(StubServer.requests.count, 1)
        let firstKey = StubServer.requests.first?.value(forHTTPHeaderField: "Idempotency-Key")

        // Survives a relaunch: a new queue on the same folder still sees both jobs.
        let relaunched = makeQueue()
        XCTAssertEqual(relaunched.pendingCount, 2)
        let stillDown = await relaunched.retry()
        XCTAssertEqual(stillDown.pending, 2)

        var count = 0
        StubServer.respond { [unowned self] _ in
            count += 1
            return saved("item-\(count)")
        }
        let back = await relaunched.retry()
        XCTAssertEqual(back.receipts.count, 2)
        XCTAssertEqual(back.pending, 0)
        XCTAssertEqual(relaunched.pendingCount, 0)
        let keys = StubServer.requests.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }
        XCTAssertEqual(Set(keys).count, 2)
        // A retried job keeps its key, so the server can't save it twice.
        XCTAssertTrue(keys.contains(try XCTUnwrap(firstKey)))
        let bodies = try StubServer.requests.map { try XCTUnwrap(Self.body(of: $0)) }
        XCTAssertTrue(bodies.allSatisfy { $0.contains("\"projectId\":\"garden\"") })

        // Nothing is sent again once delivered.
        let again = await relaunched.retry()
        XCTAssertTrue(again.receipts.isEmpty)
        XCTAssertEqual(again.pending, 0)
    }

    func testBusyServerKeepsJobQueued() async throws {
        StubServer.respond { _ in (503, Data(#"{"message":"Indexing"}"#.utf8)) }
        let delivery = try await makeQueue().capture([.text("Later")], server: server, why: nil, projectID: nil)
        XCTAssertEqual(delivery.pending, 1)
        XCTAssertNil(delivery.message)
        XCTAssertEqual(makeQueue().pendingCount, 1)
    }

    func testUnexpectedSuccessBodyKeepsJobQueued() async throws {
        StubServer.respond { _ in (200, Data("<html>captive portal</html>".utf8)) }
        let delivery = try await makeQueue().capture([.text("Later")], server: server, why: nil, projectID: nil)
        XCTAssertEqual(delivery.pending, 1)
        XCTAssertTrue(delivery.receipts.isEmpty)
        XCTAssertEqual(makeQueue().pendingCount, 1)
    }

    func testMissingTokenKeepsJobQueuedWithMessage() async throws {
        StubServer.respond { _ in (401, Data(#"{"message":"Unauthorized"}"#.utf8)) }
        let delivery = try await makeQueue().capture([.text("Later")], server: server, why: nil, projectID: nil)
        XCTAssertEqual(delivery.pending, 1)
        XCTAssertEqual(delivery.message, CaptureError.authorization.localizedDescription)
        XCTAssertEqual(makeQueue().pendingCount, 1)
    }

    func testRejectedJobLeavesQueueWithReason() async throws {
        StubServer.respond { _ in (404, Data(#"{"error":"not_found","message":"Project not found"}"#.utf8)) }
        let delivery = try await makeQueue().capture([.text("Orphan")], server: server, why: nil, projectID: "gone")
        XCTAssertEqual(delivery.failed, 1)
        XCTAssertEqual(delivery.pending, 0)
        XCTAssertEqual(delivery.message, "Project not found")
        XCTAssertTrue(delivery.onlyFailures)
        XCTAssertEqual(makeQueue().pendingCount, 0)
        XCTAssertEqual(leftovers, [])
    }

    func testOneRejectionDoesNotBlockTheRest() async throws {
        StubServer.respond { [unowned self] request in
            let body = Self.body(of: request) ?? ""
            return body.contains("bad") ? (400, Data(#"{"message":"No file"}"#.utf8)) : saved("good")
        }
        let delivery = try await makeQueue().capture([.text("bad"), .text("good")], server: server, why: nil, projectID: nil)
        XCTAssertEqual(delivery.failed, 1)
        XCTAssertEqual(delivery.receipts.map(\.itemID), ["good"])
        XCTAssertFalse(delivery.onlyFailures)
    }

    func testUnreadableJobIsDropped() async throws {
        let batch = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: batch, withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: batch.appending(path: "\(UUID().uuidString).job"))
        let queue = makeQueue()
        XCTAssertEqual(queue.pendingCount, 1)
        let delivery = await queue.retry()
        XCTAssertEqual(delivery.failed, 1)
        XCTAssertEqual(queue.pendingCount, 0)
        XCTAssertEqual(StubServer.requests.count, 0)
    }

    func testFileJobsRoundTripThroughDisk() async throws {
        StubServer.respond { _ in throw URLError(.notConnectedToInternet) }
        let file = CaptureFile(name: "photo.png", mime: "image/png", data: Data([0x89, 0x50, 0x4E, 0x47]))
        _ = try await makeQueue().capture([.file(file)], server: server, why: "Moodboard", projectID: nil)
        var seen: URLRequest?
        StubServer.respond { [unowned self] request in
            seen = request
            return saved("photo")
        }
        let delivery = await makeQueue().retry()
        XCTAssertEqual(delivery.receipts.map(\.itemID), ["photo"])
        let request = try XCTUnwrap(seen)
        XCTAssertTrue(request.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
        let body = try XCTUnwrap(Self.rawBody(of: request))
        XCTAssertNotNil(body.range(of: Data("filename=\"photo.png\"\r\nContent-Type: image/png\r\n\r\n".utf8) + file.data))
        XCTAssertNotNil(body.range(of: Data("name=\"why\"\r\n\r\nMoodboard".utf8)))
    }

    /// URLProtocol sees the body as a stream.
    private static func rawBody(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }

    private static func body(of request: URLRequest) -> String? {
        rawBody(of: request).flatMap { String(data: $0, encoding: .utf8) }
    }
}
