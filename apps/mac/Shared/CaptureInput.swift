import Foundation
import UniformTypeIdentifiers

enum CaptureInput: Codable {
    case text(String)
    case link(URL)
    case file(CaptureFile)

    static func fromText(_ raw: String) -> CaptureInput? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains(where: \.isWhitespace), let url = URL(string: text), isWebURL(url) {
            return .link(url)
        }
        return .text(text)
    }

    static func fromURL(_ url: URL) throws -> CaptureInput {
        if isWebURL(url) { return .link(url) }
        guard url.isFileURL else { throw CaptureError.unsupported }
        let hasAccess = url.startAccessingSecurityScopedResource()
        defer { if hasAccess { url.stopAccessingSecurityScopedResource() } }
        if url.pathExtension.lowercased() == "webloc",
           let data = try? CaptureFile.read(url).data,
           let properties = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: String],
           let link = properties["URL"].flatMap(URL.init(string:)), isWebURL(link) {
            return .link(link)
        }
        return .file(try CaptureFile.read(url))
    }

    private static func isWebURL(_ url: URL) -> Bool {
        ["http", "https"].contains(url.scheme?.lowercased() ?? "") && url.host != nil
    }
}

struct CaptureFile: Codable {
    static let maximumBytes = 25 * 1024 * 1024
    let name: String
    let mime: String
    let data: Data

    static func read(_ url: URL, name: String? = nil, type: UTType? = nil) throws -> CaptureFile {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true else { throw CaptureError.unsupported }
        guard let size = values.fileSize, size <= maximumBytes else { throw CaptureError.fileTooLarge }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: maximumBytes + 1) ?? Data()
        guard data.count <= maximumBytes else { throw CaptureError.fileTooLarge }
        let filename = name ?? url.lastPathComponent
        let mime = type?.preferredMIMEType ?? UTType(filenameExtension: URL(fileURLWithPath: filename).pathExtension)?.preferredMIMEType
        return CaptureFile(name: filename, mime: mime ?? "application/octet-stream", data: data)
    }
}

enum CaptureError: LocalizedError {
    case noServer
    case unsupported
    case fileTooLarge
    case authorization
    case serverUnavailable
    case rejected(String)

    var errorDescription: String? {
        switch self {
        case .noServer: return "Open Cabinet and choose a server first."
        case .unsupported: return "Choose a web link, text, or a regular file."
        case .fileTooLarge: return "Each file must be 25 MB or smaller."
        case .authorization: return "Update the device token in Cabinet’s App Settings."
        case .serverUnavailable: return "The Cabinet server is unavailable."
        case .rejected(let message): return message
        }
    }
}
