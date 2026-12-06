import AppKit
import UniformTypeIdentifiers

enum CaptureProviders {
    static func loadAll(_ providers: [NSItemProvider]) async throws -> [CaptureInput] {
        var inputs: [CaptureInput] = []
        for provider in providers {
            inputs.append(try await input(from: provider))
        }
        return inputs
    }

    private static func input(from provider: NSItemProvider) async throws -> CaptureInput {
        for type in [UTType.fileURL, UTType.url] where provider.hasItemConformingToTypeIdentifier(type.identifier) {
            if let url = try? await loadURL(from: provider, type: type) {
                return try CaptureInput.fromURL(url)
            }
        }
        if provider.canLoadObject(ofClass: NSString.self) {
            let string: String = try await withCheckedThrowingContinuation { continuation in
                _ = provider.loadObject(ofClass: NSString.self) { value, error in
                    if let value = value as? String { continuation.resume(returning: value) }
                    else { continuation.resume(throwing: error ?? CaptureError.unsupported) }
                }
            }
            if let input = CaptureInput.fromText(string) { return input }
        }

        guard let identifier = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .data) == true })
        else { throw CaptureError.unsupported }
        let type = UTType(identifier)
        let suggestedName = provider.suggestedName
        return try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
                guard let url else { continuation.resume(throwing: error ?? CaptureError.unsupported); return }
                do {
                    var name = suggestedName ?? url.lastPathComponent
                    if URL(fileURLWithPath: name).pathExtension.isEmpty, let ext = type?.preferredFilenameExtension { name += ".\(ext)" }
                    continuation.resume(returning: .file(try CaptureFile.read(url, name: name, type: type)))
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    private static func loadURL(from provider: NSItemProvider, type: UTType) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { value, error in
                if let url = value as? URL { continuation.resume(returning: url) }
                else if let data = value as? Data, let url = URL(dataRepresentation: data, relativeTo: nil) { continuation.resume(returning: url) }
                else { continuation.resume(throwing: error ?? CaptureError.unsupported) }
            }
        }
    }
}
