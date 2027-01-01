import AppKit
import Observation

/// App state: which server we talk to and whether it answered.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable {
        /// First launch, or "Change Server…".
        case choosing
        case connecting(URL)
        case connected(URL)
        case unreachable(URL, String)
    }

    private(set) var phase: Phase = .choosing
    /// The server last connected to, so "Change Server…" can be cancelled.
    private(set) var server: URL?
    /// The page on screen has a top bar to drag the window by.
    private(set) var pageDragsWindow = false

    @ObservationIgnored let store: ServerStore
    @ObservationIgnored let tokens = DeviceTokenStore.app
    @ObservationIgnored let web: WebController
    @ObservationIgnored let chrome = WindowChrome()
    @ObservationIgnored private var connectTask: Task<Void, Never>?

    init(store: ServerStore = .app) {
        self.store = store
        self.web = WebController()
        web.onLoadFailure = { [weak self] error in
            self?.webViewFailed(error)
        }
        web.onPageDrags = { [weak self] drags in
            self?.pageDragsWindow = drags
            self?.describeWindow()
        }
        web.onZoom = { [weak self] zoom in self?.chrome.zoom = zoom }
        chrome.onChange = { [weak self] in self?.describeWindow() }
        if let saved = store.serverURL {
            connect(to: saved)
        }
        #if DEBUG
        DebugSnapshot.scheduleIfRequested(web: web.webView)
        #endif
    }

    static var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    }

    /// Saves the choice and connects.
    func choose(_ url: URL) {
        store.serverURL = url
        connect(to: url)
    }

    func connect(to url: URL) {
        connectTask?.cancel()
        server = url
        phase = .connecting(url)
        connectTask = Task { [weak self] in
            let result = await HealthProbe.probe(url)
            guard let self, !Task.isCancelled else { return }
            switch result {
            case .cabinet:
                self.phase = .connected(url)
                self.web.show(server: url)
            case .notCabinet(let message), .unreachable(let message):
                self.phase = .unreachable(url, message)
            }
        }
    }

    func retry() {
        guard let server else { phase = .choosing; return }
        connect(to: server)
    }

    func changeServer() {
        connectTask?.cancel()
        phase = .choosing
    }

    /// Leaves the picker without changing anything.
    func cancelChoosing() {
        guard let server else { return }
        connect(to: server)
    }

    var canCancelChoosing: Bool { server != nil }

    var isConnected: Bool {
        if case .connected = phase { return true }
        return false
    }

    func send(_ command: WebCommand) {
        guard isConnected else { return }
        web.run(command)
    }

    /// ⌘W: closes the page's current tab, or the window when only Home is left (or another window is in front).
    func closeTabOrWindow() {
        let window = NSApp.keyWindow
        guard isConnected, let window, window == web.webView.window else {
            window?.performClose(nil)
            return
        }
        web.run(.closeTab) { closed in
            if !closed { window.performClose(nil) }
        }
    }

    /// The page leaves room for the window's three buttons, except in full screen, where there are none.
    private func describeWindow() {
        web.describeWindow(fullScreen: chrome.isFullScreen, zoom: chrome.zoom)
    }

    private func webViewFailed(_ error: Error) {
        guard case .connected(let url) = phase else { return }
        phase = .unreachable(url, error.localizedDescription)
    }
}
