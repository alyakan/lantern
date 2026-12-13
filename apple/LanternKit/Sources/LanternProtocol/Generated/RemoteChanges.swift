// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The answer to Request::Changes.
public struct RemoteChanges: Codable, Sendable, Hashable {
    /// With the branch: what it is compared with ("main", "origin/main").
    public var base: String?
    public var files: [RemoteChangedFile]

    public init(base: String? = nil, files: [RemoteChangedFile]) {
        self.base = base
        self.files = files
    }

    enum CodingKeys: String, CodingKey {
        case base
        case files
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        base = try c.decodeIfPresent(String.self, forKey: .base)
        files = try c.decode([RemoteChangedFile].self, forKey: .files)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(base, forKey: .base)
        try c.encode(files, forKey: .files)
    }
}
