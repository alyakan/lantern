// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct InsightsHabits: Codable, Sendable, Hashable {
    /// The share of Claude's calls made while the user was away (more than ten minutes after their last message), 0 to 1.
    public var away: Double
    /// One sentence that answers "how am I working?".
    public var headline: String
    /// The user's messages by hour of the day (0 to 23, local time).
    public var hours: [Int]
    /// How long a chat waits for the user once Claude has finished, the median (None: no replies to measure).
    public var replyMs: Int?

    public init(away: Double, headline: String, hours: [Int], replyMs: Int? = nil) {
        self.away = away
        self.headline = headline
        self.hours = hours
        self.replyMs = replyMs
    }

    enum CodingKeys: String, CodingKey {
        case away
        case headline
        case hours
        case replyMs = "reply_ms"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        away = try c.decode(Double.self, forKey: .away)
        headline = try c.decode(String.self, forKey: .headline)
        hours = try c.decode([Int].self, forKey: .hours)
        replyMs = try c.decodeIfPresent(Int.self, forKey: .replyMs)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(away, forKey: .away)
        try c.encode(headline, forKey: .headline)
        try c.encode(hours, forKey: .hours)
        try c.encodeIfPresent(replyMs, forKey: .replyMs)
    }
}
