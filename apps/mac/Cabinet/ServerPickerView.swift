import SwiftUI

/// First launch and "Change Server…": this Mac, or a server elsewhere.
struct ServerPickerView: View {
    let model: AppModel

    private enum LocalState: Equatable {
        case scanning
        case found(URL, String?)
        case missing
    }

    @State private var local: LocalState = .scanning
    @State private var address = ""
    @State private var checking = false
    @State private var remoteError: String?

    var body: some View {
        VStack(spacing: 28) {
            VStack(spacing: 8) {
                Text("Connect to Cabinet")
                    .font(.system(size: 28, weight: .semibold, design: .serif))
                Text("Cabinet runs as a server. Use the one on this Mac, or one on another computer over your network or Tailscale.")
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 440)
            }

            GroupBox {
                HStack(alignment: .center, spacing: 14) {
                    Image(systemName: "desktopcomputer")
                        .font(.system(size: 26))
                        .frame(width: 36)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("This Mac").font(.headline)
                        localStatus
                    }
                    Spacer()
                    switch local {
                    case .scanning:
                        ProgressView().controlSize(.small)
                    case .found(let url, _):
                        Button("Connect") { model.choose(url) }
                            .keyboardShortcut(.defaultAction)
                    case .missing:
                        Button("Scan Again") { Task { await scan() } }
                    }
                }
                .padding(8)
            }
            .frame(width: 460)

            GroupBox {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 14) {
                        Image(systemName: "network")
                            .font(.system(size: 26))
                            .frame(width: 36)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Another computer").font(.headline)
                            Text("For example mac-mini.tailnet.ts.net:4747").font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    HStack {
                        TextField("Server address", text: $address)
                            .textFieldStyle(.roundedBorder)
                            .onSubmit { Task { await connectRemote() } }
                        if checking {
                            ProgressView().controlSize(.small)
                        }
                        Button("Connect") { Task { await connectRemote() } }
                            .disabled(address.trimmingCharacters(in: .whitespaces).isEmpty || checking)
                    }
                    if let remoteError {
                        HStack(alignment: .firstTextBaseline) {
                            Text(remoteError).font(.callout).foregroundStyle(.red)
                            Spacer()
                            if let url = ServerAddress.normalize(address) {
                                Button("Use Anyway") { model.choose(url) }
                                    .buttonStyle(.link)
                            }
                        }
                    }
                }
                .padding(8)
            }
            .frame(width: 460)

            if model.canCancelChoosing {
                Button("Cancel") { model.cancelChoosing() }
                    .keyboardShortcut(.cancelAction)
            }
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
        .task { await scan() }
    }

    @ViewBuilder private var localStatus: some View {
        switch local {
        case .scanning:
            Text("Looking for a server…").font(.callout).foregroundStyle(.secondary)
        case .found(let url, let version):
            Text("Found at \(ServerAddress.displayName(url))\(version.map { " · v\($0)" } ?? "")")
                .font(.callout).foregroundStyle(.secondary)
        case .missing:
            Text("No server running. Start one with `pnpm start`.")
                .font(.callout).foregroundStyle(.secondary)
        }
    }

    private func scan() async {
        local = .scanning
        if let hit = await HealthProbe.findLocalServer() {
            local = .found(hit.url, hit.version)
        } else {
            local = .missing
        }
    }

    private func connectRemote() async {
        guard let url = ServerAddress.normalize(address) else {
            remoteError = "Enter a host name or URL, like 192.168.1.20:4747."
            return
        }
        checking = true
        remoteError = nil
        let result = await HealthProbe.probe(url, timeout: 6)
        checking = false
        if result.isCabinet {
            model.choose(url)
        } else {
            remoteError = result.message
        }
    }
}

struct ConnectingView: View {
    let server: URL

    var body: some View {
        VStack(spacing: 14) {
            ProgressView()
            Text("Connecting to \(ServerAddress.displayName(server))…")
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
    }
}

struct UnreachableView: View {
    let server: URL
    let message: String
    let retry: () -> Void
    let changeServer: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "bolt.horizontal.circle")
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(.secondary)
            Text("Can't reach Cabinet")
                .font(.system(size: 24, weight: .semibold, design: .serif))
            VStack(spacing: 6) {
                Text("\(ServerAddress.displayName(server)) isn't answering.")
                Text(message)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
                if server.host == "localhost" {
                    Text("Start the server with `pnpm start`, then try again.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            HStack(spacing: 12) {
                Button("Change Server…", action: changeServer)
                Button("Retry", action: retry)
                    .keyboardShortcut(.defaultAction)
            }
            .padding(.top, 4)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
    }
}
