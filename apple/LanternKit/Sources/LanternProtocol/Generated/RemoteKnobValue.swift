// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a knob has in the running app after a `TweakSet` (the app clamps to its own range, so it may differ from what was asked).
public struct RemoteKnobValue: Codable, Sendable, Hashable {
    public var value: Double

    public init(value: Double) {
        self.value = value
    }

    enum CodingKeys: String, CodingKey {
        case value
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        value = try c.decode(Double.self, forKey: .value)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(value, forKey: .value)
    }
}
