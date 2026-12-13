// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A model a phone may start a chat on, as the window lists it: what to send back, its name, and the effort levels it takes.
public struct RemoteModel: Codable, Sendable, Hashable {
    /// Empty: it has no effort setting.
    public var effortLevels: [String]
    public var name: String
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    public var value: String

    public init(effortLevels: [String], name: String, value: String) {
        self.effortLevels = effortLevels
        self.name = name
        self.value = value
    }

    enum CodingKeys: String, CodingKey {
        case effortLevels = "effort_levels"
        case name
        case value
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        effortLevels = try c.decode([String].self, forKey: .effortLevels)
        name = try c.decode(String.self, forKey: .name)
        value = try c.decode(String.self, forKey: .value)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(effortLevels, forKey: .effortLevels)
        try c.encode(name, forKey: .name)
        try c.encode(value, forKey: .value)
    }
}
