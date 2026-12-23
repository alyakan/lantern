// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What `TweakPreview` answers: one picture of the app (the screen as it is), or the pictures of a replay, in order.
public struct RemoteTweakPreview: Codable, Sendable, Hashable {
    public var frames: [RemoteFrame]

    public init(frames: [RemoteFrame]) {
        self.frames = frames
    }

    enum CodingKeys: String, CodingKey {
        case frames
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        frames = try c.decode([RemoteFrame].self, forKey: .frames)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(frames, forKey: .frames)
    }
}
