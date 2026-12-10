import AppKit
import SwiftUI

final class ShareViewController: NSViewController {
    override func loadView() {
        let placeholder = NSHostingView(rootView: ProgressView().padding(28).frame(width: 420, height: 180))
        view = placeholder
        preferredContentSize = NSSize(width: 420, height: 300)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        Task { @MainActor [weak self] in
            guard let self else { return }
            let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
            let providers = items.flatMap { $0.attachments ?? [] }
            var inputs: [CaptureInput] = []
            var error: String?
            do {
                inputs = try await CaptureProviders.loadAll(providers)
                if inputs.isEmpty { error = CaptureError.unsupported.localizedDescription }
            } catch let failure {
                error = failure.localizedDescription
            }

            show(CaptureForm(
                server: ServerStore.shared?.serverURL,
                queue: CaptureQueue.shared,
                initialInputs: inputs,
                initialError: CaptureSharing.appGroup == nil ? "The share extension needs a build with App Group access." : error,
                dismiss: { [weak self] in self?.finish() },
                finished: { [weak self] in self?.showResult($0) }
            ))
        }
    }

    private func showResult(_ result: CaptureDelivery) {
        let receipt = result.receipts.first
        show(VStack(alignment: .leading, spacing: 14) {
            Text(receipt == nil ? "Queued for Cabinet" : "Saved to Cabinet")
                .font(.title2).fontWeight(.semibold)
            if let message = result.message {
                Text(message).foregroundStyle(.secondary)
            } else if result.pending > 0 {
                Text("Cabinet sends it when the server is available, while the app is running.").foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                if let receipt {
                    Link("Open", destination: receipt.itemURL)
                }
                Button("Done") { [weak self] in self?.finish() }
                    .keyboardShortcut(.defaultAction)
            }
        }.padding(20).frame(width: 420))
    }

    private func show<Content: View>(_ content: Content) {
        let host = NSHostingView(rootView: content)
        host.translatesAutoresizingMaskIntoConstraints = false
        view.subviews.forEach { $0.removeFromSuperview() }
        view.addSubview(host)
        NSLayoutConstraint.activate([
            host.topAnchor.constraint(equalTo: view.topAnchor),
            host.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        preferredContentSize = host.fittingSize
    }

    private func finish() { extensionContext?.completeRequest(returningItems: nil) }
}
