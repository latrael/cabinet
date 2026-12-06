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
    var receipts: [CaptureReceipt] = []
    var pending = 0
    var message: String?
}

struct CaptureQueue {
    let folder: URL
    let tokens: DeviceTokenStore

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
        var unavailable: Set<URL> = []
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
                let job = try JSONDecoder().decode(CaptureJob.self, from: Data(contentsOf: path))
                origin = job.server
                if unavailable.contains(job.server) {
                    result.pending += 1
                    continue
                }
                let receipt = try await CaptureClient(server: job.server, token: tokens.token(for: job.server)).save(job)
                try JSONEncoder().encode(receipt).write(to: receiptPath, options: .atomic)
                try FileManager.default.removeItem(at: path)
                result.receipts.append(receipt)
            } catch {
                if let origin, error is URLError || (error as? CaptureError)?.isUnavailable == true {
                    unavailable.insert(origin)
                }
                result.pending += 1
                if error is URLError || (error as? CaptureError)?.isUnavailable == true {
                    continue
                }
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
