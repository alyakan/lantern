// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A slash command or skill the chat's claude offers.
public struct RemoteCommand: Codable, Sendable, Hashable {
    public var argumentHint: String
    public var description: String
    public var name: String

    public init(argumentHint: String, description: String, name: String) {
        self.argumentHint = argumentHint
        self.description = description
        self.name = name
    }

    enum CodingKeys: String, CodingKey {
        case argumentHint = "argument_hint"
        case description
        case name
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        argumentHint = try c.decode(String.self, forKey: .argumentHint)
        description = try c.decode(String.self, forKey: .description)
        name = try c.decode(String.self, forKey: .name)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(argumentHint, forKey: .argumentHint)
        try c.encode(description, forKey: .description)
        try c.encode(name, forKey: .name)
    }
}
