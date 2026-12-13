// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A provider-reported limit; durations are supplied by the provider, never assumed.
public struct UsageWindow: Codable, Sendable, Hashable {
    public var label: String
    public var minutes: Int?
    public var resetsAt: Int?
    public var used: Double

    public init(label: String, minutes: Int? = nil, resetsAt: Int? = nil, used: Double) {
        self.label = label
        self.minutes = minutes
        self.resetsAt = resetsAt
        self.used = used
    }

    enum CodingKeys: String, CodingKey {
        case label
        case minutes
        case resetsAt = "resets_at"
        case used
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = try c.decode(String.self, forKey: .label)
        minutes = try c.decodeIfPresent(Int.self, forKey: .minutes)
        resetsAt = try c.decodeIfPresent(Int.self, forKey: .resetsAt)
        used = try c.decode(Double.self, forKey: .used)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(label, forKey: .label)
        try c.encodeIfPresent(minutes, forKey: .minutes)
        try c.encodeIfPresent(resetsAt, forKey: .resetsAt)
        try c.encode(used, forKey: .used)
    }
}
