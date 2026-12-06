import AppKit

@MainActor
enum LocalServerClient {
    private struct HelperError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    static func send(_ action: LocalServerAction, configuration: LocalServerConfiguration) async throws -> LocalServerState {
        let fm = FileManager.default
        let directory = LocalServerProtocol.requestDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
            .appendingPathExtension(LocalServerProtocol.requestExtension)
        try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: directory) }
        let request = try JSONEncoder().encode(LocalServerRequest(action: action, configuration: configuration))
        try request.write(to: directory.appendingPathComponent(LocalServerProtocol.request), options: .atomic)
        let reply = directory.appendingPathComponent(LocalServerProtocol.reply)
        let helper = Bundle.main.bundleURL
            .appendingPathComponent("Contents/Helpers", isDirectory: true)
            .appendingPathComponent(LocalServerProtocol.helper, isDirectory: true)

        let options = NSWorkspace.OpenConfiguration()
        options.activates = false
        options.addsToRecentItems = false
        options.createsNewApplicationInstance = true
        // Sandboxed callers cannot pass launch arguments. Open the private request as a document.
        let application = try await NSWorkspace.shared.open([directory], withApplicationAt: helper, configuration: options)
        let timeout = ContinuousClock.now + .seconds(45)
        while ContinuousClock.now < timeout && !fm.fileExists(atPath: reply.path) && !application.isTerminated {
            try await Task.sleep(for: .milliseconds(100))
        }
        guard fm.fileExists(atPath: reply.path) else {
            throw HelperError("The local server helper did not reply.")
        }
        let response = try JSONDecoder().decode(LocalServerReply.self, from: Data(contentsOf: reply))
        if let state = response.state { return state }
        throw HelperError(response.error ?? "The local server helper returned an invalid response.")
    }
}
