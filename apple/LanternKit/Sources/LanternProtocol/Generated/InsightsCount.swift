// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A name and how many: the busiest project and its chats.
public struct InsightsCount: Codable, Sendable, Hashable {
    public var n: Int
    public var name: String

    public init(n: Int, name: String) {
        self.n = n
        self.name = name
    }

    enum CodingKeys: String, CodingKey {
        case n
        case name
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = try c.decode(Int.self, forKey: .n)
        name = try c.decode(String.self, forKey: .name)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(n, forKey: .n)
        try c.encode(name, forKey: .name)
    }
}
