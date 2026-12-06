import Foundation

enum CaptureSharing {
    static var appGroup: String? {
        let group = Bundle.main.object(forInfoDictionaryKey: "CabinetShareGroup") as? String
        return group.flatMap { $0.hasPrefix("group.") ? $0 : nil }
    }

    static var container: URL? {
        appGroup.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }
    }
}

/// Remembers which Cabinet server the app talks to.
struct ServerStore {
    static let serverURLKey = "serverURL"

    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    static var shared: ServerStore? {
        CaptureSharing.appGroup.flatMap { UserDefaults(suiteName: $0) }.map(ServerStore.init(defaults:))
    }

    static var app: ServerStore {
        guard let shared else { return ServerStore() }
        if shared.serverURL == nil, let old = ServerStore().serverURL {
            shared.serverURL = old
        }
        return shared
    }

    var serverURL: URL? {
        get {
            guard let raw = defaults.string(forKey: Self.serverURLKey) else { return nil }
            return ServerAddress.normalize(raw)
        }
        nonmutating set {
            if let url = newValue {
                defaults.set(ServerAddress.originString(url), forKey: Self.serverURLKey)
            } else {
                defaults.removeObject(forKey: Self.serverURLKey)
            }
        }
    }
}
