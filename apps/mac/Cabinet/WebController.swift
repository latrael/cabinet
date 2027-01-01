import AppKit
import WebKit

/// Owns the single `WKWebView` and handles its navigation, links, downloads and dialogs.
///
/// The view outlives SwiftUI view updates (and the window being closed and reopened),
/// so the page and its state survive.
@MainActor
final class WebController: NSObject {
    let webView: WKWebView
    private(set) var server: URL?
    private var downloads: [ObjectIdentifier: URL] = [:]

    /// Called when the server can't be reached while loading a page.
    var onLoadFailure: ((Error) -> Void)?
    /// The page started, or stopped, saying where the window can be dragged.
    var onPageDrags: ((Bool) -> Void)?
    var onZoom: ((CGFloat) -> Void)?
    /// The click the page may ask to drag the window with.
    private var lastMouseDown: NSEvent?

    override init() {
        let config = WKWebViewConfiguration()
        // The default store is persistent, so the passphrase session cookie and
        // localStorage survive relaunches.
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "\(WebCommand.userAgentProduct)/\(AppModel.appVersion)"
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false

        webView = PageView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true
        // Pinch goes to the page (the project board zooms itself), not to page magnification.
        webView.allowsMagnification = false
        #if DEBUG
        webView.isInspectable = true
        #endif
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        config.userContentController.add(self, name: WebCommand.dragHandler)
        NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            self?.lastMouseDown = event
            return event
        }
    }

    /// Loads the server's web UI, or reloads when it is already showing.
    func show(server url: URL) {
        let sameServer = server.map { ServerAddress.isSameOrigin($0, url) } ?? false
        server = url
        if sameServer, let current = webView.url, ServerAddress.isSameOrigin(current, url) {
            webView.reload()
        } else {
            webView.load(URLRequest(url: url))
        }
    }

    /// `completion` gets true when the page handled the command.
    func run(_ command: WebCommand, completion: ((Bool) -> Void)? = nil) {
        webView.evaluateJavaScript(command.script) { result, error in
            if let error { NSLog("Cabinet: command %@ failed: %@", command.rawValue, error.localizedDescription) }
            completion?((result as? Bool) == true)
        }
    }

    func goBack() { webView.goBack() }
    func goForward() { webView.goForward() }
    func reload() { webView.reload() }

    func zoom(by step: CGFloat?) {
        let command = step.map { $0 > 0 ? "in" : "out" } ?? "reset"
        let script = "window.dispatchEvent(new CustomEvent('cabinet:board-zoom', { detail: '\(command)', cancelable: true }))"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            guard let self, (result as? Bool) != false else { return }
            self.webView.pageZoom = step.map { min(3, max(0.5, self.webView.pageZoom + $0)) } ?? 1
            self.onZoom?(self.webView.pageZoom)
        }
    }

    /// Older pages have no `window` in their bridge and keep their own margins.
    func describeWindow(fullScreen: Bool, zoom: CGFloat) {
        webView.evaluateJavaScript("window.cabinetMac?.window?.({ fullScreen: \(fullScreen), zoom: \(zoom) }); true")
    }

    private func openExternally(_ url: URL) {
        NSWorkspace.shared.open(url)
    }
}

// MARK: - The page's top bar

/// The web view, which also takes the click that brings the window forward when it lands on the
/// page's top bar, so a window in the background can be dragged like any other.
private final class PageView: WKWebView {
    var hasTopBar = false

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        guard hasTopBar, let event else { return super.acceptsFirstMouse(for: event) }
        let point = convert(event.locationInWindow, from: nil)
        let fromTop = isFlipped ? point.y : bounds.height - point.y
        return fromTop <= WindowChrome.barHeight * pageZoom || super.acceptsFirstMouse(for: event)
    }
}

extension WebController: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Embedded players have no say over the window.
        guard message.frameInfo.isMainFrame else { return }
        switch message.body as? String {
        case "ready": pageDrags(true)
        case "gone": pageDrags(false)
        case "drag":
            // The page answers a moment later: by then the button may be up again.
            guard let event = lastMouseDown, let window = webView.window, event.window === window, NSEvent.pressedMouseButtons & 1 == 1 else { return }
            window.performDrag(with: event)
        case "double-click": webView.window?.doubleClickTitleBar()
        default: break
        }
    }

    private func pageDrags(_ on: Bool) {
        (webView as? PageView)?.hasTopBar = on
        onPageDrags?(on)
    }

    /// Another page: the native strip is back until this one says it has a top bar.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        pageDrags(false)
    }
}

// MARK: - Navigation

extension WebController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let server else {
            decisionHandler(.allow)
            return
        }
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        switch LinkPolicy.decide(url: url, server: server, isMainFrame: isMainFrame) {
        case .allow:
            decisionHandler(.allow)
        case .openExternally:
            openExternally(url)
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let disposition = (navigationResponse.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if !navigationResponse.canShowMIMEType || disposition.lowercased().hasPrefix("attachment") {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageDrags(false)
        webView.reload()
    }

    private func handleFailure(_ error: Error) {
        let nsError = error as NSError
        // Cancelled loads, and loads that turned into downloads, aren't failures.
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
        guard nsError.domain == NSURLErrorDomain else { return }
        onLoadFailure?(error)
    }
}

// MARK: - Windows, file pickers and JavaScript dialogs

extension WebController: WKUIDelegate {
    /// `target=_blank` and `window.open`: Cabinet pages load here, everything else in the browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if let server, LinkPolicy.decide(url: url, server: server, isMainFrame: true) == .allow, url.scheme?.hasPrefix("http") == true {
            webView.load(navigationAction.request)
        } else {
            openExternally(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        if let window = webView.window {
            panel.beginSheetModal(for: window) { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        present(alert, in: webView) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        present(alert, in: webView) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        present(alert, in: webView) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    private func present(_ alert: NSAlert, in webView: WKWebView, completion: @escaping (NSApplication.ModalResponse) -> Void) {
        if let window = webView.window {
            alert.beginSheetModal(for: window, completionHandler: completion)
        } else {
            completion(alert.runModal())
        }
    }
}

// MARK: - Downloads (exports, attachments)

extension WebController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let destination = Self.uniqueURL(in: folder, for: suggestedFilename)
        downloads[ObjectIdentifier(download)] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        // Bounces the Downloads stack in the Dock, like Safari does.
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            DistributedNotificationCenter.default().post(name: .init("com.apple.DownloadFileFinished"), object: url.path)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        NSLog("Cabinet: download failed: %@", error.localizedDescription)
    }

    nonisolated static func uniqueURL(in folder: URL, for filename: String) -> URL {
        let name = filename.isEmpty ? "download" : filename
        var candidate = folder.appendingPathComponent(name)
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var n = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        return candidate
    }
}
