// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A place a chat can run besides Claude Code's own default, as a phone lists it: Claude Code, Codex when a phone can answer its
/// questions, or an endpoint the user set up. What a chat started here does is the Mac's; this is only what the phone shows.
public struct RemoteProvider: Codable, Sendable, Hashable {
    /// It has an Auto mode. Without one a chat on it asks before it acts, whatever the phone asks for.
    public var auto: Bool
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    public var id: String
    public var name: String
    /// The Mac's presets (which model does what, in Claude Code) apply to it. Without them the chat runs on the provider's own model.
    public var presets: Bool

    public init(auto: Bool, id: String, name: String, presets: Bool) {
        self.auto = auto
        self.id = id
        self.name = name
        self.presets = presets
    }

    enum CodingKeys: String, CodingKey {
        case auto
        case id
        case name
        case presets
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        auto = try c.decode(Bool.self, forKey: .auto)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        presets = try c.decode(Bool.self, forKey: .presets)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(auto, forKey: .auto)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(presets, forKey: .presets)
    }
}
