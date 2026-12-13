// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The chat a phone started, once it is open on the Mac.
public struct StartedChat: Codable, Sendable, Hashable {
    public var slot: String

    public init(slot: String) {
        self.slot = slot
    }

    enum CodingKeys: String, CodingKey {
        case slot
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slot = try c.decode(String.self, forKey: .slot)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(slot, forKey: .slot)
    }
}
