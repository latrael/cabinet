import Carbon
import SwiftUI

struct CaptureShortcut: Codable, Equatable {
    static let standard = CaptureShortcut(keyCode: UInt32(kVK_Space), modifiers: UInt32(optionKey | cmdKey), label: "⌥⌘Space")
    static let key = "quickCaptureShortcut"
    let keyCode: UInt32
    let modifiers: UInt32
    let label: String

    static var saved: CaptureShortcut {
        get {
            guard let data = UserDefaults.standard.data(forKey: key),
                  let shortcut = try? JSONDecoder().decode(Self.self, from: data) else { return .standard }
            return shortcut
        }
        set {
            UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: key)
        }
    }

    init(keyCode: UInt32, modifiers: UInt32, label: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.label = label
    }

    init?(event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        guard !flags.intersection([.command, .option, .control]).isEmpty,
              let chars = event.charactersIgnoringModifiers,
              let char = chars.first, chars.count == 1,
              event.keyCode != kVK_Escape else { return nil }
        var modifiers: UInt32 = 0
        var label = ""
        if flags.contains(.control) { modifiers |= UInt32(controlKey); label += "⌃" }
        if flags.contains(.option) { modifiers |= UInt32(optionKey); label += "⌥" }
        if flags.contains(.shift) { modifiers |= UInt32(shiftKey); label += "⇧" }
        if flags.contains(.command) { modifiers |= UInt32(cmdKey); label += "⌘" }
        label += char == " " ? "Space" : String(char).uppercased()
        self.init(keyCode: UInt32(event.keyCode), modifiers: modifiers, label: label)
    }
}

@MainActor
final class CaptureHotKey {
    private var eventHandler: EventHandlerRef?
    private var registration: EventHotKeyRef?
    var action: (() -> Void)?

    func unregister() {
        if let registration { UnregisterEventHotKey(registration) }
        registration = nil
    }

    func register(_ shortcut: CaptureShortcut) -> Bool {
        unregister()
        if eventHandler == nil {
            var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: OSType(kEventHotKeyPressed))
            let status = InstallEventHandler(GetApplicationEventTarget(), { _, _, context in
                guard let context else { return OSStatus(eventNotHandledErr) }
                let hotKey = Unmanaged<CaptureHotKey>.fromOpaque(context).takeUnretainedValue()
                MainActor.assumeIsolated { hotKey.action?() }
                return noErr
            }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &eventHandler)
            guard status == noErr else { return false }
        }
        let id = EventHotKeyID(signature: 0x43414251, id: 1)
        return RegisterEventHotKey(shortcut.keyCode, shortcut.modifiers, id, GetApplicationEventTarget(), 0, &registration) == noErr
    }
}

struct QuickCaptureSettings: View {
    @State private var shortcut = CaptureShortcut.saved
    @State private var recording = false
    @State private var monitor: Any?
    @State private var message: String?

    var body: some View {
        Section("Quick capture") {
            LabeledContent("Global shortcut") {
                HStack {
                    Button(recording ? "Press a shortcut…" : shortcut.label) { startRecording() }
                    Button("Reset") { setShortcut(.standard) }
                }
            }
            if let message { Text(message).foregroundStyle(.secondary) }
        }
        .onDisappear(perform: stopRecording)
    }

    private func startRecording() {
        guard !recording else { stopRecording(); return }
        recording = true
        message = "Press a key with ⌃, ⌥, or ⌘. Press Escape to cancel."
        QuickCaptureDelegate.current?.pauseShortcut()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            if event.keyCode == kVK_Escape { stopRecording(); return nil }
            if let next = CaptureShortcut(event: event) { setShortcut(next) }
            return nil
        }
    }

    private func stopRecording() {
        guard recording else { return }
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        recording = false
        message = QuickCaptureDelegate.current?.setShortcut(shortcut) == false ? "This shortcut is already in use." : nil
    }

    private func setShortcut(_ value: CaptureShortcut) {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        recording = false
        if QuickCaptureDelegate.current?.setShortcut(value) != false {
            shortcut = value
            CaptureShortcut.saved = value
            message = nil
        } else {
            _ = QuickCaptureDelegate.current?.setShortcut(shortcut)
            message = "That shortcut is already in use. Choose another shortcut."
        }
    }
}
