#if DEBUG
import AppKit
import WebKit

/// Debug builds only: `open Cabinet.app --args -CabinetDebugSnapshot 6` writes
/// `window.png` and `web.png` to the app's sandbox tmp folder after 6 seconds, so the
/// screens can be checked from a script without Screen Recording permission.
/// Add `-CabinetDebugCommand palette` to run a menu command two seconds before, or
/// `-CabinetDebugClick 300,20` to click there (points from the top left). `debug.txt` records the
/// page's user agent, `<html>` class and bridge, and where the window's buttons are.
enum DebugSnapshot {
    @MainActor
    static func scheduleIfRequested(web: WKWebView) {
        let delay = UserDefaults.standard.double(forKey: "CabinetDebugSnapshot")
        guard delay > 0 else { return }
        let defaults = UserDefaults.standard
        // `-CabinetDebugCommand` takes a WebCommand name; `-CabinetDebugEval` takes raw JavaScript.
        let script = defaults.string(forKey: "CabinetDebugCommand").flatMap(WebCommand.init(rawValue:))?.script
            ?? defaults.string(forKey: "CabinetDebugEval")
        if let script {
            let name = String(script.prefix(40))
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, delay - 2)) {
                web.evaluateJavaScript(script) { result, error in
                    NSLog("Cabinet: debug command %@ -> %@ %@", name, String(describing: result), String(describing: error))
                }
            }
        }
        if let point = defaults.string(forKey: "CabinetDebugClick").map({ $0.split(separator: ",").compactMap { Double($0) } }), point.count == 2 {
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, delay - 2)) { click(x: point[0], y: point[1], in: web.window) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            let folder = URL(fileURLWithPath: NSTemporaryDirectory())
            if let view = NSApp.windows.first(where: { $0.isVisible && $0.contentView != nil })?.contentView,
               let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
                view.cacheDisplay(in: view.bounds, to: rep)
                try? rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("window.png"))
            }
            let probe = "[navigator.userAgent, document.documentElement.className, typeof window.cabinetMac, location.pathname].join('\\n')"
            let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { type -> String? in
                guard let button = web.window?.standardWindowButton(type), let height = web.window?.frame.height else { return nil }
                let frame = button.convert(button.bounds, to: nil)
                return "button x \(frame.minX), middle \(height - frame.midY) from the top"
            }
            web.evaluateJavaScript(probe) { result, _ in
                try? ([String(describing: result ?? "nil")] + buttons).joined(separator: "\n").write(to: folder.appendingPathComponent("debug.txt"), atomically: true, encoding: .utf8)
            }
            web.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                    try? rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("web.png"))
                }
                NSLog("Cabinet: debug snapshots written to %@ (url: %@)", folder.path, web.url?.absoluteString ?? "none")
            }
        }
    }

    @MainActor
    private static func click(x: Double, y: Double, in window: NSWindow?) {
        guard let window else { return }
        let point = NSPoint(x: x, y: window.frame.height - y)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
            guard let event else { continue }
            // A window in the background keeps its first click, so the view under the point gets it directly.
            let target = window.contentView?.superview?.hitTest(point)
            NSLog("Cabinet: debug click lands on %@", String(describing: target.map { $0.className }))
            if window.isKeyWindow { window.sendEvent(event) } else if type == .leftMouseDown { target?.mouseDown(with: event) } else { target?.mouseUp(with: event) }
        }
    }
}
#endif
