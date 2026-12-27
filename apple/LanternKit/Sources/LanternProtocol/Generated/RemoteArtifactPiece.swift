// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A piece of an artifact's text (Request::ArtifactPiece), cut between characters.
public struct RemoteArtifactPiece: Codable, Sendable, Hashable {
    /// Where in the whole text this piece ends, in bytes: the next is asked from here, and at `total` there is no next.
    public var next: Int
    public var text: String
    /// The whole text's size in bytes.
    public var total: Int
    /// The mark of the text the piece is cut from: the same for the same words, another once they change.
    public var version: String

    public init(next: Int, text: String, total: Int, version: String) {
        self.next = next
        self.text = text
        self.total = total
        self.version = version
    }

    enum CodingKeys: String, CodingKey {
        case next
        case text
        case total
        case version
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        next = try c.decode(Int.self, forKey: .next)
        text = try c.decode(String.self, forKey: .text)
        total = try c.decode(Int.self, forKey: .total)
        version = try c.decode(String.self, forKey: .version)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(next, forKey: .next)
        try c.encode(text, forKey: .text)
        try c.encode(total, forKey: .total)
        try c.encode(version, forKey: .version)
    }
}
