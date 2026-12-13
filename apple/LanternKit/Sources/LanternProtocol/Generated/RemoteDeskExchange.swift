// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// An earlier exchange on a phone's Desk, as the phone tells it: what the user said, and what came of it in a few words.
public struct RemoteDeskExchange: Codable, Sendable, Hashable {
    public var desk: String
    public var you: String

    public init(desk: String, you: String) {
        self.desk = desk
        self.you = you
    }

    enum CodingKeys: String, CodingKey {
        case desk
        case you
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        desk = try c.decode(String.self, forKey: .desk)
        you = try c.decode(String.self, forKey: .you)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(desk, forKey: .desk)
        try c.encode(you, forKey: .you)
    }
}
