// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a card shows: words only, drawn as plain text wherever they are drawn.
public struct Highlights: Codable, Sendable, Hashable {
    public var headline: String
    public var lines: [HighlightLine]
    /// How many questions, to-dos and problems did not fit.
    public var more: Int

    public init(headline: String, lines: [HighlightLine], more: Int) {
        self.headline = headline
        self.lines = lines
        self.more = more
    }

    enum CodingKeys: String, CodingKey {
        case headline
        case lines
        case more
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        headline = try c.decode(String.self, forKey: .headline)
        lines = try c.decode([HighlightLine].self, forKey: .lines)
        more = try c.decode(Int.self, forKey: .more)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(headline, forKey: .headline)
        try c.encode(lines, forKey: .lines)
        try c.encode(more, forKey: .more)
    }
}
