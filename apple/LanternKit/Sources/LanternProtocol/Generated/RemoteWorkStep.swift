// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The answer to Request::WorkStep: what the Mac did with the step.
public struct RemoteWorkStep: Codable, Sendable, Hashable {
    /// "sent" (to a chat already open) or "started" (a new chat).
    public var kind: String
    /// The chat's title, or the project's name for a new chat.
    public var to: String

    public init(kind: String, to: String) {
        self.kind = kind
        self.to = to
    }

    enum CodingKeys: String, CodingKey {
        case kind
        case to
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(String.self, forKey: .kind)
        to = try c.decode(String.self, forKey: .to)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        try c.encode(to, forKey: .to)
    }
}
