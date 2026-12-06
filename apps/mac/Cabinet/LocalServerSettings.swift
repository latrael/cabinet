import AppKit
import SwiftUI

struct LocalServerSettings: View {
    let model: AppModel

    @AppStorage("localServerCheckout") private var checkout = ""
    @AppStorage("localServerNode") private var node = ""
    @AppStorage("localServerLibrary") private var library = ""
    @AppStorage("localServerPort") private var port = 4747
    @State private var server: LocalServerState?
    @State private var action: LocalServerAction?
    @State private var error: String?

    private var configuration: LocalServerConfiguration {
        LocalServerConfiguration(checkout: checkout, node: node, library: library, port: port)
    }

    private var mayEditConfiguration: Bool {
        action == nil && server?.isLoaded == false && server?.startAtLogin == false
    }

    private var mayStart: Bool {
        action == nil && configuration.isComplete && server?.isLoaded == false
    }

    var body: some View {
        Section {
            LabeledContent("Status", value: statusText)
            Group {
                pathChoice("Library folder", path: $library, choosingFolders: true)
                LabeledContent("Port") {
                    TextField("Port", value: $port, format: .number.grouping(.never))
                        .labelsHidden()
                        .textFieldStyle(.roundedBorder)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 82)
                }
                pathChoice("Cabinet checkout", path: $checkout, choosingFolders: true)
                pathChoice("Node executable", path: $node, choosingFolders: false)
            }
            .disabled(!mayEditConfiguration)

            Toggle("Start at login", isOn: Binding(
                get: { server?.startAtLogin ?? false },
                set: { run($0 ? .enableLogin : .disableLogin) }
            ))
            .disabled(action != nil || server == nil || (!configuration.isComplete && server?.startAtLogin != true))

            HStack {
                Button("Start") { run(.start) }
                    .disabled(!mayStart)
                Button("Stop") { run(.stop) }
                    .disabled(action != nil || server?.isLoaded != true)
                Button("Restart") { run(.restart) }
                    .disabled(action != nil || server?.isLoaded != true || !configuration.isComplete)
                Spacer()
                Button("Use This Server") { model.choose(configuration.url) }
                    .disabled(action != nil || server?.phase != .running || model.server == configuration.url)
            }
            HStack {
                Button("Open Library in Finder") { run(.openLibrary) }
                    .disabled(action != nil || library.isEmpty)
                Button("Show Logs") { run(.openLogs) }
                    .disabled(action != nil)
            }
            if let message = error ?? server?.message {
                Text(message).font(.callout).foregroundStyle(.red)
            }
        } header: {
            Text("Local Server")
        } footer: {
            if !configuration.isComplete {
                Text("Choose an existing Cabinet checkout with its dependencies installed and web app built, and a Node.js executable.")
            } else if !mayEditConfiguration && action == nil {
                Text("Stop the server and turn off Start at login to change these settings.")
            }
        }
        .task {
            while !Task.isCancelled {
                if action == nil { await update(.status) }
                do { try await Task.sleep(for: .seconds(10)) }
                catch { break }
            }
        }
    }

    private var statusText: String {
        if let action {
            switch action {
            case .start: return "Starting…"
            case .stop: return "Stopping…"
            case .restart: return "Restarting…"
            default: break
            }
        }
        switch server?.phase {
        case .running: return "Running"
        case .stopped: return "Stopped"
        case .error: return "Error"
        case nil: return error == nil ? "Checking…" : "Unavailable"
        }
    }

    private func pathChoice(_ label: String, path: Binding<String>, choosingFolders: Bool) -> some View {
        LabeledContent(label) {
            Text(path.wrappedValue.isEmpty ? "None" : path.wrappedValue)
                .lineLimit(1)
                .truncationMode(.middle)
                .foregroundStyle(.secondary)
                .help(path.wrappedValue)
            Button("Choose…") {
                let panel = NSOpenPanel()
                panel.title = label
                panel.canChooseFiles = !choosingFolders
                panel.canChooseDirectories = choosingFolders
                panel.directoryURL = path.wrappedValue.isEmpty ? nil : URL(fileURLWithPath: path.wrappedValue).deletingLastPathComponent()
                if panel.runModal() == .OK, let url = panel.url {
                    path.wrappedValue = url.path
                    error = nil
                }
            }
            .accessibilityLabel("Choose \(label.lowercased())")
        }
    }

    private func run(_ requested: LocalServerAction) {
        Task { await update(requested) }
    }

    private func update(_ requested: LocalServerAction) async {
        guard action == nil else { return }
        action = requested
        defer { action = nil }
        do {
            server = try await LocalServerClient.send(requested, configuration: configuration)
            if requested != .status { error = nil }
            if requested == .restart, server?.phase == .running, model.server == configuration.url { model.retry() }
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }
}
