import Foundation

/// Remembers which Cabinet server the app talks to.
///
/// Uses `UserDefaults.standard` today. When the share extension arrives (#19) it can be
/// constructed with `UserDefaults(suiteName: "<team>.group.…")` so both targets agree.
struct ServerStore {
    static let serverURLKey = "serverURL"

    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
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
