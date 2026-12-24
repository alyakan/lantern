// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What `TweakPreview` answers: one picture of the app (the screen as it is), or a replay. A replay is pictures taken along
/// the way, in order, or (to a phone that said "tweakvideo", of an app that records) a `video`, with the picture it ends on as
/// the one frame. No frames at all: a newer request from the same phone took this one's place.
public struct RemoteTweakPreview: Codable, Sendable, Hashable {
    public var frames: [RemoteFrame]
    public var video: RemoteClip?

    public init(frames: [RemoteFrame], video: RemoteClip? = nil) {
        self.frames = frames
        self.video = video
    }

    enum CodingKeys: String, CodingKey {
        case frames
        case video
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        frames = try c.decode([RemoteFrame].self, forKey: .frames)
        video = try c.decodeIfPresent(RemoteClip.self, forKey: .video)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(frames, forKey: .frames)
        try c.encodeIfPresent(video, forKey: .video)
    }
}
