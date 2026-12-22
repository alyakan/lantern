// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemoteThreadFile: Codable, Sendable, Hashable {
    public var added: Int
    public var path: String
    public var removed: Int

    public init(added: Int, path: String, removed: Int) {
        self.added = added
        self.path = path
        self.removed = removed
    }

    enum CodingKeys: String, CodingKey {
        case added
        case path
        case removed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        added = try c.decode(Int.self, forKey: .added)
        path = try c.decode(String.self, forKey: .path)
        removed = try c.decode(Int.self, forKey: .removed)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(added, forKey: .added)
        try c.encode(path, forKey: .path)
        try c.encode(removed, forKey: .removed)
    }
}
