// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One changed file in a Changes view.
public struct RemoteChangedFile: Codable, Sendable, Hashable {
    public var added: Int
    public var created: Bool
    public var deleted: Bool
    /// Absolute, on the Mac.
    public var path: String
    public var removed: Int

    public init(added: Int, created: Bool, deleted: Bool, path: String, removed: Int) {
        self.added = added
        self.created = created
        self.deleted = deleted
        self.path = path
        self.removed = removed
    }

    enum CodingKeys: String, CodingKey {
        case added
        case created
        case deleted
        case path
        case removed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        added = try c.decode(Int.self, forKey: .added)
        created = try c.decode(Bool.self, forKey: .created)
        deleted = try c.decode(Bool.self, forKey: .deleted)
        path = try c.decode(String.self, forKey: .path)
        removed = try c.decode(Int.self, forKey: .removed)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(added, forKey: .added)
        try c.encode(created, forKey: .created)
        try c.encode(deleted, forKey: .deleted)
        try c.encode(path, forKey: .path)
        try c.encode(removed, forKey: .removed)
    }
}
