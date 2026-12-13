// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A pull request's place in a stack: each is based on the branch of the one below.
public struct RemoteWorkStack: Codable, Sendable, Hashable {
    /// The bottom one's number: what the stack is known by.
    public var id: Int
    /// How tall the stack is.
    public var of: Int
    /// The number of the one it is based on (none at the bottom).
    public var on: Int?
    /// 1 at the bottom.
    public var pos: Int

    public init(id: Int, of: Int, on: Int? = nil, pos: Int) {
        self.id = id
        self.of = of
        self.on = on
        self.pos = pos
    }

    enum CodingKeys: String, CodingKey {
        case id
        case of
        case on
        case pos
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        of = try c.decode(Int.self, forKey: .of)
        on = try c.decodeIfPresent(Int.self, forKey: .on)
        pos = try c.decode(Int.self, forKey: .pos)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(of, forKey: .of)
        try c.encodeIfPresent(on, forKey: .on)
        try c.encode(pos, forKey: .pos)
    }
}
