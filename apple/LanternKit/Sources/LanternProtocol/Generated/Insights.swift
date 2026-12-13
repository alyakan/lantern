// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Insights for one stretch of time (the answer to Request::Insights, and the window's Insights panel).
public struct Insights: Codable, Sendable, Hashable {
    /// What it is compared with: "the week before".
    public var before: String
    public var done: InsightsDone
    public var from: Int
    public var habits: InsightsHabits
    public var range: InsightsRange
    public var savings: InsightsSavings
    public var to: Int
    public var usage: InsightsUsage

    public init(before: String, done: InsightsDone, from: Int, habits: InsightsHabits, range: InsightsRange, savings: InsightsSavings, to: Int, usage: InsightsUsage) {
        self.before = before
        self.done = done
        self.from = from
        self.habits = habits
        self.range = range
        self.savings = savings
        self.to = to
        self.usage = usage
    }

    enum CodingKeys: String, CodingKey {
        case before
        case done
        case from
        case habits
        case range
        case savings
        case to
        case usage
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        before = try c.decode(String.self, forKey: .before)
        done = try c.decode(InsightsDone.self, forKey: .done)
        from = try c.decode(Int.self, forKey: .from)
        habits = try c.decode(InsightsHabits.self, forKey: .habits)
        range = try c.decode(InsightsRange.self, forKey: .range)
        savings = try c.decode(InsightsSavings.self, forKey: .savings)
        to = try c.decode(Int.self, forKey: .to)
        usage = try c.decode(InsightsUsage.self, forKey: .usage)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(before, forKey: .before)
        try c.encode(done, forKey: .done)
        try c.encode(from, forKey: .from)
        try c.encode(habits, forKey: .habits)
        try c.encode(range, forKey: .range)
        try c.encode(savings, forKey: .savings)
        try c.encode(to, forKey: .to)
        try c.encode(usage, forKey: .usage)
    }
}
