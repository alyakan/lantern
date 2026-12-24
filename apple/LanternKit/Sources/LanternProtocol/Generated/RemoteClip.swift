// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A replay of a running app recorded as a video: an H.264 mp4 in base64 (no sound), how long it plays and its size in pixels.
/// The Mac has checked it (see crate::clip) before it goes anywhere.
public struct RemoteClip: Codable, Sendable, Hashable {
    public var data: String
    public var durationMs: Int
    public var height: Int
    public var width: Int

    public init(data: String, durationMs: Int, height: Int, width: Int) {
        self.data = data
        self.durationMs = durationMs
        self.height = height
        self.width = width
    }

    enum CodingKeys: String, CodingKey {
        case data
        case durationMs = "duration_ms"
        case height
        case width
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        data = try c.decode(String.self, forKey: .data)
        durationMs = try c.decode(Int.self, forKey: .durationMs)
        height = try c.decode(Int.self, forKey: .height)
        width = try c.decode(Int.self, forKey: .width)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(data, forKey: .data)
        try c.encode(durationMs, forKey: .durationMs)
        try c.encode(height, forKey: .height)
        try c.encode(width, forKey: .width)
    }
}
