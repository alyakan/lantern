// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemotePullHeadline: Codable, Sendable, Hashable {
    public var ready: Bool
    public var text: String

    public init(ready: Bool, text: String) {
        self.ready = ready
        self.text = text
    }

    enum CodingKeys: String, CodingKey {
        case ready
        case text
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ready = try c.decode(Bool.self, forKey: .ready)
        text = try c.decode(String.self, forKey: .text)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ready, forKey: .ready)
        try c.encode(text, forKey: .text)
    }
}
