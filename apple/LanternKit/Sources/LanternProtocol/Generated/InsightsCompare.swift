// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A figure now, and in the stretch before (None: nothing then to compare with).
public struct InsightsCompare: Codable, Sendable, Hashable {
    public var before: Double?
    public var now: Double

    public init(before: Double? = nil, now: Double) {
        self.before = before
        self.now = now
    }

    enum CodingKeys: String, CodingKey {
        case before
        case now
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        before = try c.decodeIfPresent(Double.self, forKey: .before)
        now = try c.decode(Double.self, forKey: .now)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(before, forKey: .before)
        try c.encode(now, forKey: .now)
    }
}
