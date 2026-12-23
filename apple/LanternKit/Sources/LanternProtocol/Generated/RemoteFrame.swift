// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One picture of a running app's screen, for a Knobs card: a JPEG in base64, and how many milliseconds into the film it was taken.
public struct RemoteFrame: Codable, Sendable, Hashable {
    public var atMs: Int
    public var data: String

    public init(atMs: Int, data: String) {
        self.atMs = atMs
        self.data = data
    }

    enum CodingKeys: String, CodingKey {
        case atMs = "at_ms"
        case data
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        atMs = try c.decode(Int.self, forKey: .atMs)
        data = try c.decode(String.self, forKey: .data)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(atMs, forKey: .atMs)
        try c.encode(data, forKey: .data)
    }
}
