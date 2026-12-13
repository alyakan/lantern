// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A part of the whole (a project, a model): its weighted tokens and its share, 0 to 1.
public struct InsightsShare: Codable, Sendable, Hashable {
    public var name: String
    public var share: Double
    public var weighted: Int

    public init(name: String, share: Double, weighted: Int) {
        self.name = name
        self.share = share
        self.weighted = weighted
    }

    enum CodingKeys: String, CodingKey {
        case name
        case share
        case weighted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        share = try c.decode(Double.self, forKey: .share)
        weighted = try c.decode(Int.self, forKey: .weighted)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(share, forKey: .share)
        try c.encode(weighted, forKey: .weighted)
    }
}
