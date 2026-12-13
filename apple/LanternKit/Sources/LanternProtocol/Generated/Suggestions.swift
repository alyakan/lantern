// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The answer to Request::Suggest.
public struct Suggestions: Codable, Sendable, Hashable {
    /// When they were made (ms since the epoch).
    public var generatedAt: Int
    public var items: [Suggestion]

    public init(generatedAt: Int, items: [Suggestion]) {
        self.generatedAt = generatedAt
        self.items = items
    }

    enum CodingKeys: String, CodingKey {
        case generatedAt = "generated_at"
        case items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        generatedAt = try c.decode(Int.self, forKey: .generatedAt)
        items = try c.decode([Suggestion].self, forKey: .items)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(generatedAt, forKey: .generatedAt)
        try c.encode(items, forKey: .items)
    }
}
