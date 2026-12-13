// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A project a phone may start a chat in: one the user already works in on this Mac (a chat open there, or a recent one).
public struct RemoteProject: Codable, Sendable, Hashable {
    /// What the phone sends back to start a chat there: the project's folder. The Mac decides whether it is one.
    public var id: String
    /// The folder's name, for showing.
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
    }
}
