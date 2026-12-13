// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What the Desk says back to a message typed on a phone's Desk (the answer to Request::DeskTalk), and what it does with it, as
/// RemoteDeskRoute (None: it only replied). `say` is plain text, only ever shown to the user.
public struct RemoteDeskTalk: Codable, Sendable, Hashable {
    public var route: RemoteDeskRoute?
    public var say: String

    public init(route: RemoteDeskRoute? = nil, say: String) {
        self.route = route
        self.say = say
    }

    enum CodingKeys: String, CodingKey {
        case route
        case say
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        route = try c.decodeIfPresent(RemoteDeskRoute.self, forKey: .route)
        say = try c.decode(String.self, forKey: .say)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(route, forKey: .route)
        try c.encode(say, forKey: .say)
    }
}
