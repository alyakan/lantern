// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A chat open on the Mac, by its slot and title.
public struct RemoteWorkChat: Codable, Sendable, Hashable {
    public var slot: String
    public var title: String

    public init(slot: String, title: String) {
        self.slot = slot
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case slot
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slot = try c.decode(String.self, forKey: .slot)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(slot, forKey: .slot)
        try c.encode(title, forKey: .title)
    }
}
