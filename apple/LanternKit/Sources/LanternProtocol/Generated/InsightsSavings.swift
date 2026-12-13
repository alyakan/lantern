// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct InsightsSavings: Codable, Sendable, Hashable {
    /// The share of the context read from the cache, 0 to 1.
    public var cached: InsightsCompare
    /// The size of a chat's first call (what every chat starts with: the system prompt, tools and skills), the median.
    public var chatStart: InsightsCompare
    /// One sentence that answers "are the savings working?".
    public var headline: String
    /// What the figures suggest, when something stands out.
    public var note: String?
    /// Tokens of context each call sends.
    public var perCall: InsightsCompare

    public init(cached: InsightsCompare, chatStart: InsightsCompare, headline: String, note: String? = nil, perCall: InsightsCompare) {
        self.cached = cached
        self.chatStart = chatStart
        self.headline = headline
        self.note = note
        self.perCall = perCall
    }

    enum CodingKeys: String, CodingKey {
        case cached
        case chatStart = "chat_start"
        case headline
        case note
        case perCall = "per_call"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cached = try c.decode(InsightsCompare.self, forKey: .cached)
        chatStart = try c.decode(InsightsCompare.self, forKey: .chatStart)
        headline = try c.decode(String.self, forKey: .headline)
        note = try c.decodeIfPresent(String.self, forKey: .note)
        perCall = try c.decode(InsightsCompare.self, forKey: .perCall)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(cached, forKey: .cached)
        try c.encode(chatStart, forKey: .chatStart)
        try c.encode(headline, forKey: .headline)
        try c.encodeIfPresent(note, forKey: .note)
        try c.encode(perCall, forKey: .perCall)
    }
}
