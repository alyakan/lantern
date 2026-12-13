// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Earlier turns of a chat (the answer to Request::Earlier): `hidden` is how many still come before them.
public struct EarlierPage: Codable, Sendable, Hashable {
    public var events: [RemoteEvent]
    public var hidden: Int

    public init(events: [RemoteEvent], hidden: Int) {
        self.events = events
        self.hidden = hidden
    }

    enum CodingKeys: String, CodingKey {
        case events
        case hidden
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        events = try c.decode([RemoteEvent].self, forKey: .events)
        hidden = try c.decode(Int.self, forKey: .hidden)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(events, forKey: .events)
        try c.encode(hidden, forKey: .hidden)
    }
}
