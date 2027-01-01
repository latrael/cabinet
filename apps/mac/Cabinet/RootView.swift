import SwiftUI
import WebKit

/// The window's content: the web UI once connected, native screens otherwise.
struct RootView: View {
    let model: AppModel
    /// The web view stays mounted once it has loaded, so the page keeps its state
    /// while a native screen covers it.
    @State private var webMounted = false

    var body: some View {
        ZStack(alignment: .top) {
            if webMounted {
                WebViewHost(webView: model.web.webView)
                    .opacity(model.isConnected ? 1 : 0)
                    .allowsHitTesting(model.isConnected)
            }

            switch model.phase {
            case .choosing:
                ServerPickerView(model: model)
                    .transition(.opacity)
            case .connecting(let url):
                ConnectingView(server: url)
            case .unreachable(let url, let message):
                UnreachableView(server: url, message: message, retry: model.retry, changeServer: model.changeServer)
            case .connected:
                EmptyView()
            }

            // The title bar is hidden, so this strip keeps the window draggable: over the native
            // screens, sign-in and pages of older servers, which leave this band clear. A page that
            // says where its own top bar can be dragged gets the clicks up there itself.
            if !(model.isConnected && model.pageDragsWindow) {
                WindowDragArea()
                    .frame(height: WindowDragArea.height)
                    .frame(maxWidth: .infinity)
            }
        }
        .background(WindowReader(chrome: model.chrome))
        .ignoresSafeArea()
        .frame(minWidth: 720, minHeight: 520)
        .onChange(of: model.isConnected, initial: true) { _, connected in
            if connected { webMounted = true }
        }
    }
}

struct WebViewHost: NSViewRepresentable {
    let webView: WKWebView

    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

/// A transparent band that works like a title bar.
struct WindowDragArea: NSViewRepresentable {
    static let height: CGFloat = 28

    final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }

        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 {
                window?.doubleClickTitleBar()
            } else {
                window?.performDrag(with: event)
            }
        }
    }

    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}
