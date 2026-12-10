import AppKit
import SwiftUI
import UserNotifications

@MainActor
final class QuickCaptureDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private(set) static weak var current: QuickCaptureDelegate?

    private let hotKey = CaptureHotKey()
    private var statusItem: NSStatusItem?
    private var panel: NSPanel?
    private var refreshTask: Task<Void, Never>?
    private var openMain: (() -> Void)?
    private weak var model: AppModel?
    private var inboxCount: Int?
    private var shortcutAvailable = true
    private var queuedError: String?
    private var openingURLs: [URL] = []
    private var notifying: Set<UUID> = []

    private var server: URL? { model?.store.serverURL ?? ServerStore.app.serverURL }
    private var queue: CaptureQueue { .app(tokens: model?.tokens ?? .app) }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Self.current = self
        NSApp.servicesProvider = self
        NSUpdateDynamicServices()
        let notifications = UNUserNotificationCenter.current()
        notifications.delegate = self
        let open = UNNotificationAction(identifier: "cabinet.open", title: "Open", options: .foreground)
        let saved = UNNotificationCategory(identifier: "cabinet.capture", actions: [open], intentIdentifiers: [])
        notifications.setNotificationCategories([saved])

        hotKey.action = { [weak self] in self?.showPanel() }
        _ = setShortcut(.saved)

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            let receiver = CaptureStatusView(frame: button.bounds)
            receiver.autoresizingMask = [.width, .height]
            receiver.activate = { [weak self] event in
                if event.type == .rightMouseDown || event.modifierFlags.contains(.control) { self?.showStatusMenu() }
                else { self?.showPanel() }
            }
            receiver.receive = { [weak self] pasteboard in self?.captureDropped(pasteboard) ?? false }
            button.addSubview(receiver)
            button.target = self
            button.action = #selector(statusAction)
        }
        statusItem = item
        updateStatus()
        refreshTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    func configure(model: AppModel, openMain: @escaping () -> Void) {
        self.model = model
        self.openMain = openMain
        if !openingURLs.isEmpty {
            let urls = openingURLs
            openingURLs.removeAll()
            captureImmediately(urls: urls)
        }
    }

    /// Keep running with the window closed, so the shortcut, menu bar item and retries still work.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { openMain?() }
        return true
    }

    /// Files dropped on the Dock icon (and documents opened with Cabinet) go straight to the Inbox.
    func application(_ application: NSApplication, open urls: [URL]) {
        if model == nil { openingURLs.append(contentsOf: urls); return }
        captureImmediately(urls: urls)
    }

    /// Services → Save to Cabinet. Links and files (a link dropped on the Dock icon arrives
    /// this way too) go straight to the Inbox; selected text opens the panel to add why.
    @objc func saveToCabinet(_ pasteboard: NSPasteboard, userData: String?, error: AutoreleasingUnsafeMutablePointer<NSString?>) {
        if pasteboard.availableType(from: [.fileURL, .URL]) != nil, captureDropped(pasteboard) { return }
        guard let string = pasteboard.string(forType: .string), let input = CaptureInput.fromText(string) else {
            error.pointee = "Select some text to save to Cabinet."
            return
        }
        showPanel(initial: [input])
    }

    func pauseShortcut() { hotKey.unregister() }

    @discardableResult
    func setShortcut(_ shortcut: CaptureShortcut) -> Bool {
        shortcutAvailable = hotKey.register(shortcut)
        updateStatus()
        return shortcutAvailable
    }

    private func showPanel(initial: [CaptureInput] = [], error: String? = nil) {
        if let panel, panel.isVisible, initial.isEmpty, error == nil {
            panel.makeKeyAndOrderFront(nil)
            return
        }
        panel?.orderOut(nil)
        let newPanel = FloatingCapturePanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 260),
            styleMask: [.titled, .closable, .nonactivatingPanel, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        newPanel.titleVisibility = .hidden
        newPanel.titlebarAppearsTransparent = true
        newPanel.standardWindowButton(.closeButton)?.isHidden = true
        newPanel.isMovableByWindowBackground = true
        newPanel.isReleasedWhenClosed = false
        newPanel.level = .floating
        newPanel.hidesOnDeactivate = false
        newPanel.tabbingMode = .disallowed
        newPanel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]

        newPanel.contentView = NSHostingView(rootView: CaptureForm(
            server: server,
            queue: queue,
            initialInputs: initial,
            initialError: error,
            openCabinet: { [weak self] in self?.openCabinet() },
            dismiss: { [weak newPanel] in newPanel?.orderOut(nil) },
            finished: { [weak self, weak newPanel] delivery in
                newPanel?.orderOut(nil)
                self?.confirmation(delivery, userInitiated: true)
            }
        ))
        newPanel.center()
        panel = newPanel
        newPanel.makeKeyAndOrderFront(nil)
    }

    private func captureDropped(_ pasteboard: NSPasteboard) -> Bool {
        let urls = pasteboard.readObjects(forClasses: [NSURL.self]) as? [URL] ?? []
        if !urls.isEmpty {
            captureImmediately(urls: urls)
            return true
        }
        if let text = pasteboard.string(forType: .string), case .link(let url)? = CaptureInput.fromText(text) {
            captureImmediately(urls: [url])
            return true
        }
        return false
    }

    private func captureImmediately(urls: [URL]) {
        var inputs: [CaptureInput] = []
        var errors: [String] = []
        for url in urls {
            do { inputs.append(try CaptureInput.fromURL(url)) }
            catch { errors.append(error.localizedDescription) }
        }
        if !errors.isEmpty || server == nil {
            showPanel(initial: inputs, error: errors.first)
            return
        }
        guard let server, !inputs.isEmpty else { return }
        let queue = queue
        Task {
            do {
                let delivery = try await queue.capture(inputs, server: server, why: nil, projectID: nil)
                if delivery.onlyFailures {
                    showPanel(initial: inputs, error: delivery.message)
                } else {
                    confirmation(delivery, userInitiated: true)
                }
            } catch {
                showPanel(initial: inputs, error: error.localizedDescription)
            }
        }
    }

    private func refresh() async {
        let delivery = await queue.retry()
        queuedError = delivery.failed > 0 ? nil : delivery.message
        confirmation(CaptureDelivery(receipts: queue.receipts(), failed: delivery.failed, message: delivery.message), userInitiated: false)
        await refreshInbox()
    }

    private func refreshInbox() async {
        let target = server
        let count: Int?
        if let target {
            let client = CaptureClient(server: target, token: queue.tokens.token(for: target))
            count = try? await client.inboxCount()
        } else {
            count = nil
        }
        guard target == server else { return }
        inboxCount = count
        updateStatus()
    }

    private func confirmation(_ delivery: CaptureDelivery, userInitiated: Bool) {
        updateStatus()
        let receipts = delivery.receipts.filter { notifying.insert($0.id).inserted }
        guard !receipts.isEmpty || userInitiated || delivery.failed > 0 else { return }
        if userInitiated { queuedError = delivery.message ?? queuedError }
        Task {
            let center = UNUserNotificationCenter.current()
            let status = await center.notificationSettings().authorizationStatus
            var allowed = status == .authorized || status == .provisional
            if userInitiated && status == .notDetermined {
                allowed = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
            }
            var announced: Set<UUID> = []
            if allowed {
                for receipt in receipts {
                    let content = UNMutableNotificationContent()
                    content.title = "Saved to Cabinet"
                    content.body = "Open the saved item."
                    content.userInfo = ["url": receipt.itemURL.absoluteString]
                    content.categoryIdentifier = "cabinet.capture"
                    let request = UNNotificationRequest(identifier: receipt.id.uuidString, content: content, trigger: nil)
                    if (try? await center.add(request)) != nil { announced.insert(receipt.id) }
                }
                if userInitiated, delivery.pending > 0 {
                    let content = UNMutableNotificationContent()
                    content.title = "Queued for Cabinet"
                    content.body = delivery.message ?? "Cabinet will retry when the server is available."
                    try? await center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
                }
                if delivery.failed > 0 {
                    let content = UNMutableNotificationContent()
                    content.title = delivery.failed == 1 ? "Cabinet couldn’t save a capture" : "Cabinet couldn’t save \(delivery.failed) captures"
                    content.body = delivery.message ?? "The server refused it."
                    try? await center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
                }
            }
            if userInitiated && (!allowed || announced.count < receipts.count) {
                let alert = NSAlert()
                alert.messageText = !receipts.isEmpty ? "Saved to Cabinet" : delivery.pending > 0 ? "Queued for Cabinet" : "Cabinet couldn’t save this"
                alert.informativeText = delivery.message ?? (delivery.pending > 0 ? "Cabinet will retry when the server is available." : "")
                if !receipts.isEmpty { alert.addButton(withTitle: "Open") }
                alert.addButton(withTitle: "Done")
                if alert.runModal() == .alertFirstButtonReturn, let receipt = receipts.first {
                    openItem(receipt.itemURL)
                }
                announced.formUnion(receipts.map(\.id))
            }
            queue.acknowledge(announced)
            notifying.subtract(receipts.map(\.id))
            if userInitiated { await refreshInbox() }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        if let address = response.notification.request.content.userInfo["url"] as? String, let url = URL(string: address) {
            await openItem(url)
        }
    }

    private func openItem(_ url: URL) {
        openCabinet()
        if let model, let origin = model.server, ServerAddress.isSameOrigin(origin, url), model.isConnected {
            model.web.webView.load(URLRequest(url: url))
        } else {
            NSWorkspace.shared.open(url)
        }
    }

    private func updateStatus() {
        guard let button = statusItem?.button else { return }
        button.image = NSImage(systemSymbolName: "tray", accessibilityDescription: nil)
        button.imagePosition = .imageLeft
        button.title = inboxCount.map(String.init) ?? ""
        let status = inboxCount.map { "Cabinet, \($0) in Inbox" } ?? "Cabinet"
        button.setAccessibilityLabel(status)
        button.toolTip = shortcutAvailable ? status : "\(status). The global shortcut is already in use."
    }

    @objc private func statusAction() { showPanel() }

    private func showStatusMenu() {
        guard let button = statusItem?.button else { return }
        let menu = NSMenu()
        menu.addItem(withTitle: "Quick Capture…", action: #selector(statusAction), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Open Cabinet", action: #selector(openCabinet), keyEquivalent: "").target = self
        let pending = queue.pendingCount
        if pending > 0 {
            menu.addItem(.separator())
            menu.addItem(withTitle: "Retry \(pending) queued", action: #selector(retryQueued), keyEquivalent: "").target = self
            if let queuedError { menu.addItem(NSMenuItem(title: queuedError, action: nil, keyEquivalent: "")) }
        }
        menu.popUp(positioning: nil, at: NSPoint(x: button.bounds.minX, y: button.bounds.minY), in: button)
    }

    @objc private func retryQueued() { Task { await refresh() } }

    @objc private func openCabinet() {
        panel?.orderOut(nil)
        NSApp.activate(ignoringOtherApps: true)
        openMain?()
    }
}

private final class FloatingCapturePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { orderOut(nil) }
}

private final class CaptureStatusView: NSView {
    var activate: ((NSEvent) -> Void)?
    var receive: ((NSPasteboard) -> Bool)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([.fileURL, .URL, .string])
    }

    required init?(coder: NSCoder) { nil }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) { activate?(event) }
    override func rightMouseDown(with event: NSEvent) { activate?(event) }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { .copy }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        receive?(sender.draggingPasteboard) ?? false
    }
}
