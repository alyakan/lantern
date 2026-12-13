// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A button: Request::PullStep sends its `key` back, and the Mac does the step it names, written there.
public struct RemotePullStep: Codable, Sendable, Hashable {
    public var key: String
    public var label: String

    public init(key: String, label: String) {
        self.key = key
        self.label = label
    }

    enum CodingKeys: String, CodingKey {
        case key
        case label
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(label, forKey: .label)
    }
}
