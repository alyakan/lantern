// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemoteShipStep: Codable, Sendable, Hashable {
    /// The exact command, with its values filled in.
    public var command: String
    public var label: String

    public init(command: String, label: String) {
        self.command = command
        self.label = label
    }

    enum CodingKeys: String, CodingKey {
        case command
        case label
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        command = try c.decode(String.self, forKey: .command)
        label = try c.decode(String.self, forKey: .label)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(command, forKey: .command)
        try c.encode(label, forKey: .label)
    }
}
