// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A piece of a picture (Request::ArtifactPicture).
public struct RemoteArtifactPicture: Codable, Sendable, Hashable {
    /// The piece's bytes in base64 (standard alphabet, no line breaks).
    public var data: String
    /// "image/png", "image/jpeg", "image/gif", "image/webp" or "image/svg+xml".
    public var mediaType: String
    /// Where in the whole picture this piece ends, in bytes: the next is asked from here, and at `total` there is no next.
    public var next: Int
    /// The whole picture's size in bytes, as it is sent.
    public var total: Int
    /// The mark of the picture this piece is of.
    public var version: String

    public init(data: String, mediaType: String, next: Int, total: Int, version: String) {
        self.data = data
        self.mediaType = mediaType
        self.next = next
        self.total = total
        self.version = version
    }

    enum CodingKeys: String, CodingKey {
        case data
        case mediaType = "media_type"
        case next
        case total
        case version
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        data = try c.decode(String.self, forKey: .data)
        mediaType = try c.decode(String.self, forKey: .mediaType)
        next = try c.decode(Int.self, forKey: .next)
        total = try c.decode(Int.self, forKey: .total)
        version = try c.decode(String.self, forKey: .version)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(data, forKey: .data)
        try c.encode(mediaType, forKey: .mediaType)
        try c.encode(next, forKey: .next)
        try c.encode(total, forKey: .total)
        try c.encode(version, forKey: .version)
    }
}
