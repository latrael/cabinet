import SwiftUI

@main
struct CabinetApp: App {
    @NSApplicationDelegateAdaptor(QuickCaptureDelegate.self) private var quickCapture
    @Environment(\.openWindow) private var openWindow
    @State private var model = AppModel()

    var body: some Scene {
        Window("Cabinet", id: "main") {
            RootView(model: model)
                .onAppear {
                    quickCapture.configure(model: model) { openWindow(id: "main") }
                }
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentMinSize)
        .defaultSize(width: 1280, height: 840)
        .commands { CabinetCommands(model: model) }

        Settings {
            SettingsView(model: model)
        }
    }
}

/// Menu bar items. Web UI shortcuts are forwarded through `WebCommand`.
struct CabinetCommands: Commands {
    let model: AppModel

    var body: some Commands {
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { model.send(.settings) }
                .keyboardShortcut(",")
                .disabled(!model.isConnected)
            SettingsLink { Text("App Settings…") }
                .keyboardShortcut(",", modifiers: [.command, .option])
            Button("Change Server…") { model.changeServer() }
        }

        CommandGroup(replacing: .newItem) {
            Button("New Capture") { model.send(.capture) }
                .keyboardShortcut("n")
                .disabled(!model.isConnected)
            Button("New Note") { model.send(.newNote) }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                .disabled(!model.isConnected)
            Button("New Tab") { model.send(.newTab) }
                .keyboardShortcut("t")
                .disabled(!model.isConnected)
        }

        CommandGroup(replacing: .saveItem) {
            Button("Close Tab") { model.closeTabOrWindow() }
                .keyboardShortcut("w")
        }

        CommandGroup(replacing: .textEditing) {
            Button("Find") { model.send(.search) }
                .keyboardShortcut("f")
                .disabled(!model.isConnected)
        }

        CommandGroup(before: .toolbar) {
            Button("Toggle Sidebar") { model.send(.toggleSidebar) }
                .keyboardShortcut("\\")
                .disabled(!model.isConnected)
            Button("Reload Page") { model.web.reload() }
                .keyboardShortcut("r")
                .disabled(!model.isConnected)
            Divider()
            Button("Actual Size") { model.web.zoom(by: nil) }
                .keyboardShortcut("0")
            Button("Zoom In") { model.web.zoom(by: 0.1) }
                .keyboardShortcut("+")
            Button("Zoom Out") { model.web.zoom(by: -0.1) }
                .keyboardShortcut("-")
            Divider()
        }

        CommandMenu("Go") {
            Group {
                Button("Search") { model.send(.palette) }
                    .keyboardShortcut("k")
                Divider()
                Button("Back") { model.web.goBack() }
                    .keyboardShortcut("[")
                Button("Forward") { model.web.goForward() }
                    .keyboardShortcut("]")
                Divider()
                Button("Home") { model.send(.home) }
                    .keyboardShortcut("h", modifiers: [.command, .shift])
                Button("Today") { model.send(.today) }
                    .keyboardShortcut("t", modifiers: [.command, .shift])
            }
            .disabled(!model.isConnected)
        }
    }
}
