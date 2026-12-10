import Darwin
import Foundation

struct CaptureJob: Codable, Identifiable {
    let id: UUID
    let server: URL
    let input: CaptureInput
    let why: String?
    let projectID: String?
}

struct CaptureReceipt: Codable, Identifiable {
    let id: UUID
    let server: URL
    let itemID: String

    var itemURL: URL { server.appending(path: "item").appending(component: itemID) }
}

struct CaptureDelivery {
    /// Saved now. Each receipt stays on disk until `acknowledge` (after the notification).
    var receipts: [CaptureReceipt] = []
    /// Still queued: the server is unreachable, busy, or needs a device token.
    var pending = 0
    /// Refused by the server (a 4xx such as a missing project) or unreadable. Retrying
    /// wouldn't help, so these leave the queue and `message` says why.
    var failed = 0
    var message: String?

    /// Nothing was saved or queued: the panel keeps its content and shows the error.
    var onlyFailures: Bool { receipts.isEmpty && pending == 0 && failed > 0 }
}

/// The capture outbox. Every capture is written to disk first, then sent, so nothing is
/// lost while the server is unreachable. Cabinet retries the outbox in the background,
/// and the Share extension writes to the same folder through the App Group.
struct CaptureQueue {
    let folder: URL
    let tokens: DeviceTokenStore
    var session: URLSession = CaptureClient.defaultSession

    static func app(tokens: DeviceTokenStore) -> CaptureQueue {
        let base = CaptureSharing.container ?? URL.applicationSupportDirectory
        return CaptureQueue(folder: base.appending(path: "Cabinet/CaptureOutbox", directoryHint: .isDirectory), tokens: tokens)
    }

    static var shared: CaptureQueue? {
        guard let base = CaptureSharing.container, let tokens = DeviceTokenStore.shared else { return nil }
        return CaptureQueue(folder: base.appending(path: "Cabinet/CaptureOutbox", directoryHint: .isDirectory), tokens: tokens)
    }

    var pendingCount: Int { jobFiles.count }

    private var jobFiles: [URL] { files(endingIn: "job") }

    func capture(_ inputs: [CaptureInput], server: URL, why: String?, projectID: String?) async throws -> CaptureDelivery {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let jobs = inputs.map { CaptureJob(id: UUID(), server: server, input: $0, why: why, projectID: projectID) }
        // Publish a whole submission at once so the other process never sees a half-written batch.
        let batch = UUID().uuidString
        let staged = folder.appending(component: ".\(batch)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: staged, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: staged) }
        let encoder = JSONEncoder()
        for job in jobs {
            try encoder.encode(job).write(to: staged.appending(component: "\(job.id.uuidString).job"), options: .atomic)
        }
        let published = folder.appending(component: batch, directoryHint: .isDirectory)
        try FileManager.default.moveItem(at: staged, to: published)
        return await deliver(jobs.map { published.appending(component: "\($0.id.uuidString).job") })
    }

    func retry() async -> CaptureDelivery {
        await deliver(jobFiles)
    }

    func receipts() -> [CaptureReceipt] {
        files(endingIn: "receipt").compactMap { path in
            let receipt = try? JSONDecoder().decode(CaptureReceipt.self, from: Data(contentsOf: path))
            return receipt
        }
    }

    func acknowledge(_ ids: Set<UUID>) {
        for path in files(endingIn: "receipt") where UUID(uuidString: path.deletingPathExtension().lastPathComponent).map(ids.contains) == true {
            try? FileManager.default.removeItem(at: path)
            cleanBatch(path.deletingLastPathComponent())
        }
    }

    private func files(endingIn ext: String) -> [URL] {
        let manager = FileManager.default
        let batches = (try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.creationDateKey], options: .skipsHiddenFiles)) ?? []
        return batches.sorted {
            let first = (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            let second = (try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            return first < second
        }.flatMap { batch in
            ((try? manager.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.pathExtension == ext }
        }
    }

    private func deliver(_ paths: [URL]) async -> CaptureDelivery {
        var result = CaptureDelivery()
        // Servers that just failed: their remaining jobs wait for the next retry.
        var skipped: Set<URL> = []
        for path in paths {
            if Task.isCancelled { break }
            // A Share invocation and Cabinet’s background retry can see the same file.
            // Lock this job until its receipt is persisted or the attempt fails.
            let fd = open(path.path(percentEncoded: false), O_RDONLY | O_NOFOLLOW)
            guard fd >= 0 else { continue }
            defer { close(fd) }
            guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
                result.pending += 1
                continue
            }
            guard FileManager.default.fileExists(atPath: path.path(percentEncoded: false)) else { continue }
            var origin: URL?
            do {
                let receiptPath = path.deletingPathExtension().appendingPathExtension("receipt")
                if FileManager.default.fileExists(atPath: receiptPath.path(percentEncoded: false)) {
                    try FileManager.default.removeItem(at: path)
                    continue
                }
                let job: CaptureJob
                do {
                    job = try JSONDecoder().decode(CaptureJob.self, from: Data(contentsOf: path))
                } catch is DecodingError {
                    throw CaptureError.rejected("A queued capture couldn’t be read and was removed.")
                }
                origin = job.server
                if skipped.contains(job.server) {
                    result.pending += 1
                    continue
                }
                let client = CaptureClient(server: job.server, token: tokens.token(for: job.server), session: session)
                let receipt = try await client.save(job)
                try JSONEncoder().encode(receipt).write(to: receiptPath, options: .atomic)
                try FileManager.default.removeItem(at: path)
                result.receipts.append(receipt)
            } catch CaptureError.rejected(let message) {
                // The server refused this job; sending it again would only fail again.
                try? FileManager.default.removeItem(at: path)
                cleanBatch(path.deletingLastPathComponent())
                result.failed += 1
                result.message = message
            } catch {
                if let origin { skipped.insert(origin) }
                result.pending += 1
                // Unreachable or busy servers are expected while offline: stay quiet and retry.
                if error is URLError || (error as? CaptureError)?.isUnavailable == true { continue }
                result.message = error.localizedDescription
            }
        }
        return result
    }

    private func cleanBatch(_ batch: URL) {
        if (try? FileManager.default.contentsOfDirectory(atPath: batch.path(percentEncoded: false)))?.isEmpty == true {
            try? FileManager.default.removeItem(at: batch)
        }
    }
}

private extension CaptureError {
    var isUnavailable: Bool {
        if case .serverUnavailable = self { return true }
        return false
    }
}
