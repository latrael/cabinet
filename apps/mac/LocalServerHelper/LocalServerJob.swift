import AppKit
import Darwin

@MainActor
struct LocalServerJob {
    private struct CommandResult {
        let code: Int32
        let output: String

        func value() throws -> String {
            guard code == 0 else { throw JobError(output.isEmpty ? "The command exited with status \(code)." : output) }
            return output
        }
    }

    private struct JobError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    private struct LoadedJob {
        let pid: Int?
    }

    private let fm = FileManager.default
    private let home: URL
    private let label = "\(LocalServerProtocol.appID).LocalServer"
    private var domain: String { "gui/\(getuid())" }
    private var target: String { "\(domain)/\(label)" }
    private var stateDirectory: URL { home.appendingPathComponent("Library/Application Support/Cabinet/LocalServer", isDirectory: true) }
    private var logs: URL { home.appendingPathComponent("Library/Logs/Cabinet", isDirectory: true) }
    private var savedJob: URL { stateDirectory.appendingPathComponent("\(label).plist") }
    private var loginJob: URL { home.appendingPathComponent("Library/LaunchAgents/\(label).plist") }

    init(home: URL) {
        self.home = home
    }

    func perform(_ request: LocalServerRequest) async throws -> LocalServerState {
        let config = request.configuration
        if request.action == .status { return try await status(config) }
        try fm.createDirectory(at: stateDirectory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let lock = open(stateDirectory.appendingPathComponent("service.lock").path, O_CREAT | O_NOFOLLOW | O_CLOEXEC | O_RDWR, 0o600)
        guard lock >= 0 else { throw JobError("Could not open the local server state.") }
        defer { close(lock) }
        guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw JobError("Another local server action is in progress.") }

        switch request.action {
        case .status:
            break
        case .start:
            try await start(config)
        case .stop:
            try await stop()
        case .restart:
            try validate(config)
            try await stop()
            let deadline = ContinuousClock.now + .seconds(5)
            while !portAvailable(config.port) && ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(150))
            }
            try await start(config)
        case .enableLogin:
            try validate(config)
            try install(config, at: loginJob)
        case .disableLogin:
            if fm.fileExists(atPath: loginJob.path) {
                try fm.removeItem(at: loginJob)
            }
        case .openLibrary:
            try openInFinder(URL(fileURLWithPath: config.library, isDirectory: true))
        case .openLogs:
            try fm.createDirectory(at: logs, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try openInFinder(logs)
        }
        return try await status(config)
    }

    private func launchctl(_ args: [String]) throws -> CommandResult {
        try run("/bin/launchctl", args)
    }

    private func run(_ executable: String, _ args: [String]) throws -> CommandResult {
        let pipe = Pipe()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = args
        process.standardOutput = pipe
        process.standardError = pipe
        try process.run()
        let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        return CommandResult(code: process.terminationStatus, output: output.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func inspect() throws -> LoadedJob? {
        let result = try launchctl(["print", target])
        if result.code == 113 { return nil }
        let lines = try result.value().split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        let path = lines.first(where: { $0.hasPrefix("path = ") }).map { String($0.dropFirst("path = ".count)) }
        let resolved = path.map { installedPath(URL(fileURLWithPath: $0)) }
        guard [savedJob, loginJob].contains(where: { installedPath($0) == resolved }) else {
            throw JobError("A different job is using Cabinet’s local server label.")
        }
        let pid = lines.first(where: { $0.hasPrefix("pid = ") }).flatMap { Int($0.dropFirst("pid = ".count)) }
        return LoadedJob(pid: pid)
    }

    // A running job can outlive its login plist. Canonicalize the parent even after unlinking the file.
    private func installedPath(_ url: URL) -> String {
        url.deletingLastPathComponent().resolvingSymlinksInPath().appendingPathComponent(url.lastPathComponent).path
    }

    private func status(_ config: LocalServerConfiguration) async throws -> LocalServerState {
        let login = fm.fileExists(atPath: loginJob.path)
        guard let job = try inspect() else {
            return LocalServerState(phase: .stopped, startAtLogin: login, isLoaded: false)
        }
        let running = job.pid != nil && config.isComplete
        if running, await HealthProbe.probe(config.url, timeout: 1).isCabinet {
            return LocalServerState(phase: .running, startAtLogin: login, isLoaded: true)
        }
        return LocalServerState(phase: .error, startAtLogin: login, isLoaded: true,
                                message: "Cabinet did not answer its health check. Open the logs for details.")
    }

    private func stop() async throws {
        guard try inspect() != nil else { return }
        _ = try launchctl(["bootout", target]).value()
        let deadline = ContinuousClock.now + .seconds(17)
        while try inspect() != nil {
            guard ContinuousClock.now < deadline else { throw JobError("Cabinet is still stopping. Check the logs for details.") }
            try await Task.sleep(for: .milliseconds(150))
        }
    }

    private func start(_ config: LocalServerConfiguration) async throws {
        try validate(config)
        if try inspect() == nil {
            guard portAvailable(config.port) else {
                throw JobError("Port \(config.port) is already in use. Select another port or stop the other server.")
            }
            let path = fm.fileExists(atPath: loginJob.path) ? loginJob : savedJob
            try install(config, at: path)
            _ = try launchctl(["bootstrap", domain, path.path]).value()
        }
        let deadline = ContinuousClock.now + .seconds(12)
        repeat {
            let current = try await status(config)
            if current.phase == .running { return }
            try await Task.sleep(for: .milliseconds(250))
        } while ContinuousClock.now < deadline
    }

    private func validate(_ config: LocalServerConfiguration) throws {
        guard config.isComplete,
              config.checkout.hasPrefix("/"), config.library.hasPrefix("/"), config.node.hasPrefix("/") else {
            throw JobError("Choose a checkout, a Node executable, a library folder and a valid port.")
        }
        let checkout = URL(fileURLWithPath: config.checkout, isDirectory: true)
        guard fm.fileExists(atPath: checkout.appendingPathComponent("apps/cli/src/main.ts").path),
              fm.fileExists(atPath: checkout.appendingPathComponent("apps/web/dist/index.html").path),
              fm.fileExists(atPath: checkout.appendingPathComponent("node_modules").path) else {
            throw JobError("Choose a Cabinet checkout with dependencies installed and the web app built.")
        }
        guard fm.isExecutableFile(atPath: config.node),
              URL(fileURLWithPath: config.node).lastPathComponent == "node" else {
            throw JobError("Choose the Node executable from your Node.js installation.")
        }
        var directory: ObjCBool = false
        guard fm.fileExists(atPath: config.library, isDirectory: &directory), directory.boolValue else {
            throw JobError("The selected library folder no longer exists.")
        }
    }

    private func install(_ config: LocalServerConfiguration, at path: URL) throws {
        try fm.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.createDirectory(at: logs, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let nodeDirectory = URL(fileURLWithPath: config.node).deletingLastPathComponent().path
        let job: [String: Any] = [
            "Label": label,
            "ProgramArguments": [
                config.node, "\(config.checkout)/apps/cli/src/main.ts", "start",
                "--library", config.library, "--host", "127.0.0.1", "--port", String(config.port),
            ],
            "WorkingDirectory": config.checkout,
            "EnvironmentVariables": [
                "HOME": home.path,
                "PATH": "\(nodeDirectory):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            ],
            "RunAtLoad": true,
            "ProcessType": "Background",
            "ExitTimeOut": 15,
            "StandardOutPath": logs.appendingPathComponent("stdout.log").path,
            "StandardErrorPath": logs.appendingPathComponent("stderr.log").path,
        ]
        try PropertyListSerialization.data(fromPropertyList: job, format: .xml, options: 0).write(to: path, options: .atomic)
    }

    private func openInFinder(_ url: URL) throws {
        guard fm.fileExists(atPath: url.path), NSWorkspace.shared.open(url) else {
            throw JobError("Could not open the folder in Finder.")
        }
    }

    private func portAvailable(_ port: Int) -> Bool {
        let descriptor = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
        guard descriptor >= 0 else { return false }
        defer { close(descriptor) }
        var reuse: Int32 = 1
        setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = UInt16(port).bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        return withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 && listen(descriptor, 1) == 0
            }
        }
    }
}
