// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A thread a coordinator suggested, for the phone to start or dismiss (the brief it would start with stays on the Mac).
public struct RemoteThreadSuggestion: Codable, Sendable, Hashable {
    public var id: String
    public var name: String
    public var why: String

    public init(id: String, name: String, why: String) {
        self.id = id
        self.name = name
        self.why = why
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case why
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        why = try c.decode(String.self, forKey: .why)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(why, forKey: .why)
    }
}
