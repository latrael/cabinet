import SwiftUI

struct CaptureForm: View {
    let server: URL?
    let queue: CaptureQueue?
    let initialInputs: [CaptureInput]
    var initialError: String? = nil
    var openCabinet: (() -> Void)? = nil
    let dismiss: () -> Void
    let finished: (CaptureDelivery) -> Void

    @State private var content = ""
    @State private var attachments: [CaptureInput] = []
    @State private var why = ""
    @State private var projectID: String?
    @State private var projects: [CaptureProject] = []
    @State private var error: String?
    @State private var working = false
    @FocusState private var focused: Bool

    private var inputs: [CaptureInput] {
        var inputs = attachments
        if let input = CaptureInput.fromText(content) { inputs.insert(input, at: 0) }
        return inputs
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Save to Cabinet").font(.title2).fontWeight(.semibold)
            TextField("Paste a link or text", text: $content, axis: .vertical)
                .lineLimit(2...6)
                .textFieldStyle(.roundedBorder)
                .focused($focused)
                .onKeyPress(keys: [.return], phases: .down) { press in
                    if press.modifiers.contains(.shift) { return .ignored }
                    save()
                    return .handled
                }
            if !attachments.isEmpty {
                ScrollView {
                    VStack(alignment: .leading) {
                        ForEach(attachments.indices, id: \.self) { index in
                            HStack {
                                Label(attachmentName(attachments[index]), systemImage: "paperclip")
                                    .lineLimit(1)
                                Spacer()
                                Button {
                                    attachments.remove(at: index)
                                } label: {
                                    Image(systemName: "xmark.circle")
                                }
                                .buttonStyle(.borderless)
                                .accessibilityLabel("Remove attachment")
                            }
                        }
                    }
                }
                .frame(height: min(CGFloat(attachments.count) * 21, 126))
            }
            TextField("Why (optional)", text: $why)
                .textFieldStyle(.roundedBorder)
            Picker("Project", selection: $projectID) {
                Text("Inbox").tag(String?.none)
                ForEach(projects) { project in
                    Text(project.title).tag(Optional(project.id))
                }
            }
            if let error {
                Text(error).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            } else if server == nil {
                Text(CaptureError.noServer.localizedDescription).foregroundStyle(.secondary)
            } else if queue == nil {
                Text("The share extension needs a build with App Group access.").foregroundStyle(.secondary)
            }
            HStack {
                Button("Add Files…", action: selectFiles)
                if let openCabinet { Button("Open Cabinet", action: openCabinet) }
                Spacer()
                if working { ProgressView().controlSize(.small) }
                Button("Cancel", action: dismiss).keyboardShortcut(.cancelAction)
                Button("Save", action: save).keyboardShortcut(.defaultAction)
                    .buttonStyle(.borderedProminent)
                    .disabled(working || inputs.isEmpty || server == nil || queue == nil)
            }
        }
        .padding(20)
        .frame(width: 420)
        .dropDestination(for: URL.self) { urls, _ in
            addFiles(urls)
            return true
        }
        .task {
            error = initialError
            for input in initialInputs {
                switch input {
                case .text(let text) where content.isEmpty: content = text
                case .link(let url) where content.isEmpty: content = url.absoluteString
                default: attachments.append(input)
                }
            }
            focused = true
            if let server, let queue {
                let client = CaptureClient(server: server, token: queue.tokens.token(for: server))
                projects = (try? await client.projects()) ?? []
            }
        }
    }

    private func attachmentName(_ input: CaptureInput) -> String {
        switch input {
        case .file(let file): return file.name
        case .link(let url): return url.absoluteString
        case .text(let text): return text
        }
    }

    private func addFiles(_ urls: [URL]) {
        error = nil
        for url in urls {
            do { attachments.append(try CaptureInput.fromURL(url)) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func selectFiles() {
        let picker = NSOpenPanel()
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = true
        picker.begin { response in
            if response == .OK { addFiles(picker.urls) }
        }
    }

    private func save() {
        guard !working, let server, let queue, !inputs.isEmpty else { return }
        let explanation = why.trimmingCharacters(in: .whitespacesAndNewlines)
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                let result = try await queue.capture(inputs, server: server, why: explanation.isEmpty ? nil : explanation, projectID: projectID)
                // Keep what was typed when the server refused everything, so it can be fixed and saved again.
                if result.onlyFailures {
                    self.error = result.message ?? "Cabinet couldn’t save this."
                } else {
                    finished(result)
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
