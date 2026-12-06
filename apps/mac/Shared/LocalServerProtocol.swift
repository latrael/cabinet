import Foundation

struct LocalServerConfiguration: Codable, Equatable {
    var checkout = ""
    var node = ""
    var library = ""
    var port = 4747

    var isComplete: Bool {
        !checkout.isEmpty && !node.isEmpty && !library.isEmpty && (1...65535).contains(port)
    }

    var url: URL {
        ServerAddress.local(port: port)
    }
}

enum LocalServerAction: String, Codable {
    case status, start, stop, restart, enableLogin, disableLogin, openLibrary, openLogs
}

struct LocalServerRequest: Codable {
    let action: LocalServerAction
    let configuration: LocalServerConfiguration
}

struct LocalServerState: Codable, Equatable {
    enum Phase: String, Codable {
        case running, stopped, error
    }

    let phase: Phase
    let startAtLogin: Bool
    let isLoaded: Bool
    var message: String? = nil
}

struct LocalServerReply: Codable {
    let state: LocalServerState?
    let error: String?
}

enum LocalServerProtocol {
    static let appID = "io.github.latrael.Cabinet"
    static let helper = "Cabinet Local Server.app"
    static let request = "request.json"
    static let reply = "reply.json"
    static let requestExtension = "cabinet-server-request"
    static let requestsFolder = "Library/Application Support/CabinetLocalServerRequests"

    static var requestDirectory: URL {
        URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent(requestsFolder, isDirectory: true)
    }
}
