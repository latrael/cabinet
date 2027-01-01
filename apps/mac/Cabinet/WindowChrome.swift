import AppKit
import SwiftUI

/// The window has no title bar of its own. The page's top bar stands in for it: these keep the
/// window's three buttons in the middle of that bar and say when the window is full screen.
@MainActor
final class WindowChrome {
    /// How tall the page's top bar is (`--sh-top` in the web UI's shell.css), at 100% zoom.
    static let barHeight: CGFloat = 42
    /// From the window's left edge to the first button.
    private static let inset: CGFloat = 14

    /// Full screen or not, or the page's zoom, changed.
    var onChange: (() -> Void)?
    private(set) var isFullScreen = false
    var zoom: CGFloat = 1 {
        didSet {
            placeButtons()
            onChange?()
        }
    }

    private weak var window: NSWindow?
    private var observers: [NSObjectProtocol] = []

    func attach(to window: NSWindow) {
        guard window !== self.window else { return }
        observers.forEach(NotificationCenter.default.removeObserver)
        self.window = window
        isFullScreen = window.styleMask.contains(.fullScreen)
        observers = [
            on(NSWindow.willEnterFullScreenNotification, window) { $0.setFullScreen(true) },
            on(NSWindow.willExitFullScreenNotification, window) { $0.setFullScreen(false) },
            on(NSWindow.didExitFullScreenNotification, window) { $0.placeButtons() },
            on(NSWindow.didResizeNotification, window) { $0.placeButtons() },
            on(NSWindow.didBecomeKeyNotification, window) { $0.placeButtons() },
        ]
        // macOS lays the title bar out again on its own, for example when the appearance changes.
        if let bar = titleBar {
            bar.postsFrameChangedNotifications = true
            observers.append(on(NSView.frameDidChangeNotification, bar) { $0.placeButtons() })
        }
        placeButtons()
        onChange?()
    }

    private func on(_ name: Notification.Name, _ object: Any, _ run: @escaping @MainActor (WindowChrome) -> Void) -> NSObjectProtocol {
        NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { if let self { run(self) } }
        }
    }

    private func setFullScreen(_ on: Bool) {
        isFullScreen = on
        onChange?()
    }

    /// The view macOS keeps the three buttons in. Without it they stay where macOS puts them.
    private var titleBar: NSView? { window?.standardWindowButton(.closeButton)?.superview?.superview }

    private func placeButtons() {
        guard let window, !isFullScreen, !window.styleMask.contains(.fullScreen), let bar = titleBar, let frame = bar.superview?.bounds else { return }
        let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap(window.standardWindowButton)
        guard buttons.count == 3 else { return }
        let height = max(28, (Self.barHeight * zoom).rounded())
        let target = NSRect(x: 0, y: frame.height - height, width: frame.width, height: height)
        if bar.frame != target { bar.frame = target }
        let step = buttons[1].frame.minX - buttons[0].frame.minX
        for (i, button) in buttons.enumerated() {
            let origin = NSPoint(x: Self.inset + CGFloat(i) * step, y: ((height - button.frame.height) / 2).rounded())
            if button.frame.origin != origin { button.setFrameOrigin(origin) }
        }
    }
}

extension NSWindow {
    /// What a double-click on a title bar does, as chosen in System Settings.
    func doubleClickTitleBar() {
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize" {
        case "Minimize": performMiniaturize(nil)
        case "None": break
        default: performZoom(nil)
        }
    }
}

/// Tells `WindowChrome` which window it is in.
struct WindowReader: NSViewRepresentable {
    let chrome: WindowChrome

    final class ReaderView: NSView {
        var chrome: WindowChrome?
        override func viewDidMoveToWindow() {
            if let window { chrome?.attach(to: window) }
        }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> ReaderView {
        let view = ReaderView()
        view.chrome = chrome
        return view
    }
    func updateNSView(_ nsView: ReaderView, context: Context) {}
}
