#if DEBUG
import AppKit
import WebKit

/// Debug builds only: `open Cabinet.app --args -CabinetDebugSnapshot 6` writes
/// `window.png` and `web.png` to the app's sandbox tmp folder after 6 seconds, so the
/// screens can be checked from a script without Screen Recording permission.
/// Add `-CabinetDebugCommand palette` to run a menu command two seconds before, and
/// `debug.txt` records the page's user agent, `<html>` class and bridge.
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
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            let folder = URL(fileURLWithPath: NSTemporaryDirectory())
            if let view = NSApp.windows.first(where: { $0.isVisible && $0.contentView != nil })?.contentView,
               let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
                view.cacheDisplay(in: view.bounds, to: rep)
                try? rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("window.png"))
            }
            let probe = "[navigator.userAgent, document.documentElement.className, typeof window.cabinetMac, location.pathname].join('\\n')"
            web.evaluateJavaScript(probe) { result, _ in
                try? String(describing: result ?? "nil").write(to: folder.appendingPathComponent("debug.txt"), atomically: true, encoding: .utf8)
            }
            web.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                    try? rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("web.png"))
                }
                NSLog("Cabinet: debug snapshots written to %@ (url: %@)", folder.path, web.url?.absoluteString ?? "none")
            }
        }
    }
}
#endif
