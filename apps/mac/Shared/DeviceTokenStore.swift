import Foundation
import Security

/// Stores the per-server device token (#17) in the Keychain, one generic-password item
/// per server origin. The web view keeps using its session cookie; the token is for
/// native calls (quick capture, the share extension).
struct DeviceTokenStore {
    static let defaultService = "io.github.latrael.Cabinet.device-token"

    enum KeychainError: Error, Equatable, LocalizedError {
        case status(OSStatus)

        var errorDescription: String? {
            switch self {
            case .status(let status):
                let text = SecCopyErrorMessageString(status, nil) as String? ?? "OSStatus \(status)"
                return "Keychain error: \(text)"
            }
        }
    }

    let service: String
    let accessGroup: String?
    private let migratePrivateToken: Bool

    init(service: String = DeviceTokenStore.defaultService, accessGroup: String? = nil, migratePrivateToken: Bool = false) {
        self.service = service
        self.accessGroup = accessGroup
        self.migratePrivateToken = migratePrivateToken
    }

    static var app: DeviceTokenStore {
        DeviceTokenStore(accessGroup: CaptureSharing.appGroup, migratePrivateToken: true)
    }

    static var shared: DeviceTokenStore? {
        CaptureSharing.appGroup.map { DeviceTokenStore(accessGroup: $0) }
    }

    private func baseQuery(for server: URL) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: ServerAddress.originString(server),
        ]
        if let accessGroup {
            query[kSecAttrAccessGroup as String] = accessGroup
            query[kSecUseDataProtectionKeychain as String] = true
        }
        return query
    }

    func token(for server: URL) -> String? {
        var query = baseQuery(for: server)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data {
            return String(data: data, encoding: .utf8)
        }
        if accessGroup != nil, migratePrivateToken, let legacy = DeviceTokenStore(service: service).token(for: server) {
            try? setToken(legacy, for: server)
            return legacy
        }
        return nil
    }

    func setToken(_ token: String, for server: URL) throws {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            try removeToken(for: server)
            return
        }
        let data = Data(trimmed.utf8)
        let query = baseQuery(for: server)
        let update: [String: Any] = [kSecValueData as String: data]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData as String] = data
            add[kSecAttrLabel as String] = "Cabinet device token (\(ServerAddress.displayName(server)))"
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeychainError.status(status) }
    }

    func removeToken(for server: URL) throws {
        let status = SecItemDelete(baseQuery(for: server) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError.status(status) }
        if accessGroup != nil, migratePrivateToken {
            try DeviceTokenStore(service: service).removeToken(for: server)
        }
    }
}
