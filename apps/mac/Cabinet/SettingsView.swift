import SwiftUI

/// Native preferences (⌥⌘,): the server and its device token. ⌘, opens the web UI's Settings.
struct SettingsView: View {
    let model: AppModel

    @State private var token = ""
    @State private var hasToken = false
    @State private var status: String?

    var body: some View {
        Form {
            Section("Server") {
                LabeledContent("Connected to") {
                    Text(model.server.map(ServerAddress.originString) ?? "None")
                        .textSelection(.enabled)
                }
                Button("Change Server…") { model.changeServer() }
            }

            Section {
                SecureField("Device token", text: $token, prompt: Text(hasToken ? "Stored in the Keychain" : "Paste a device token"))
                HStack {
                    Button("Save Token") { save() }
                        .disabled(model.server == nil || token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    Button("Remove") { remove() }
                        .disabled(model.server == nil || !hasToken)
                    Spacer()
                    if let status {
                        Text(status).font(.callout).foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text("Device token")
            } footer: {
                Text("Used by quick capture and the share extension to talk to this server. The web view signs in with your passphrase instead.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }

            LocalServerSettings(model: model)
            QuickCaptureSettings()

            Section {
                LabeledContent("Version", value: AppModel.appVersion)
            }
        }
        .formStyle(.grouped)
        .frame(width: 520, height: 690)
        .onAppear(perform: refresh)
        .onChange(of: model.server) { refresh() }
    }

    private func refresh() {
        token = ""
        status = nil
        hasToken = model.server.flatMap { model.tokens.token(for: $0) } != nil
    }

    private func save() {
        guard let server = model.server else { return }
        do {
            try model.tokens.setToken(token, for: server)
            token = ""
            hasToken = true
            status = "Saved"
        } catch {
            status = error.localizedDescription
        }
    }

    private func remove() {
        guard let server = model.server else { return }
        do {
            try model.tokens.removeToken(for: server)
            hasToken = false
            status = "Removed"
        } catch {
            status = error.localizedDescription
        }
    }
}
