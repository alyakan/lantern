// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A picture a phone attaches to a message, as it travels: the phone has already made it small (a JPEG at most 1568 px
/// on its long side), and `data` is its bytes in base64 (standard alphabet, no line breaks).
public struct RemoteImage: Codable, Sendable, Hashable {
    public var data: String
    /// "image/jpeg", "image/png", "image/webp" or "image/gif".
    public var mediaType: String

    public init(data: String, mediaType: String) {
        self.data = data
        self.mediaType = mediaType
    }

    enum CodingKeys: String, CodingKey {
        case data
        case mediaType = "media_type"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        data = try c.decode(String.self, forKey: .data)
        mediaType = try c.decode(String.self, forKey: .mediaType)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(data, forKey: .data)
        try c.encode(mediaType, forKey: .mediaType)
    }
}
