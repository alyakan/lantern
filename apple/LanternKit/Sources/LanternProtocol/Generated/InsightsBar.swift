// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One bar of a chart: an hour (today) or a day, and its weighted tokens.
public struct InsightsBar: Codable, Sendable, Hashable {
    public var label: String
    public var weighted: Int

    public init(label: String, weighted: Int) {
        self.label = label
        self.weighted = weighted
    }

    enum CodingKeys: String, CodingKey {
        case label
        case weighted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = try c.decode(String.self, forKey: .label)
        weighted = try c.decode(Int.self, forKey: .weighted)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(label, forKey: .label)
        try c.encode(weighted, forKey: .weighted)
    }
}
