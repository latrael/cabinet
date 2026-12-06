import AppKit
import Darwin

@main
final class LocalServerHelper: NSObject, NSApplicationDelegate {
    private var isServing = false

    @MainActor
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let helper = LocalServerHelper()
        app.delegate = helper
        withExtendedLifetime(helper) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task {
            try? await Task.sleep(for: .seconds(4))
            if !isServing { NSApplication.shared.terminate(nil) }
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard !isServing, let directory = urls.first, directory.isFileURL else { return }
        isServing = true
        Task {
            await serve(directory)
            application.terminate(nil)
        }
    }

    @MainActor
    private func serve(_ requestDirectory: URL) async {
        guard let home = getpwuid(getuid()).map({ String(cString: $0.pointee.pw_dir) }) else { return }
        let userHome = URL(fileURLWithPath: home, isDirectory: true)
        let root = userHome.appendingPathComponent("Library/Containers/\(LocalServerProtocol.appID)/Data", isDirectory: true)
            .appendingPathComponent(LocalServerProtocol.requestsFolder, isDirectory: true)
            .resolvingSymlinksInPath()
        let directory = requestDirectory.resolvingSymlinksInPath()
        guard directory.deletingLastPathComponent().path == root.path,
              directory.pathExtension == LocalServerProtocol.requestExtension,
              UUID(uuidString: directory.deletingPathExtension().lastPathComponent) != nil,
              let attributes = try? FileManager.default.attributesOfItem(atPath: directory.path),
              attributes[.type] as? FileAttributeType == .typeDirectory,
              attributes[.ownerAccountID] as? Int == Int(getuid()),
              attributes[.posixPermissions] as? Int == 0o700 else { return }

        let result: LocalServerReply
        do {
            let requestPath = directory.appendingPathComponent(LocalServerProtocol.request)
            let requestFile = try requestPath.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard requestFile.isRegularFile == true, requestFile.isSymbolicLink != true,
                  (requestFile.fileSize ?? Int.max) <= 16_384 else { return }
            let request = try JSONDecoder().decode(LocalServerRequest.self, from: Data(contentsOf: requestPath))
            let state = try await LocalServerJob(home: userHome).perform(request)
            result = LocalServerReply(state: state, error: nil)
        } catch {
            result = LocalServerReply(state: nil, error: error.localizedDescription)
        }
        try? JSONEncoder().encode(result).write(to: directory.appendingPathComponent(LocalServerProtocol.reply), options: .atomic)
    }
}
