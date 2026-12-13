// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A preset of the Mac's Settings › Models, as a phone lists it: which model does what, in a chat.
public struct RemotePreset: Codable, Sendable, Hashable {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    public var id: String
    public var name: String
    /// One line about what it does: "Sonnet · Opus advisor · Haiku subagents".
    public var summary: String

    public init(id: String, name: String, summary: String) {
        self.id = id
        self.name = name
        self.summary = summary
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case summary
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        summary = try c.decode(String.self, forKey: .summary)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(summary, forKey: .summary)
    }
}
