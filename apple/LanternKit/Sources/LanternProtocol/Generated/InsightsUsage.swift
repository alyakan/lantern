// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct InsightsUsage: Codable, Sendable, Hashable {
    public var bars: [InsightsBar]
    /// One sentence that answers "where is my usage going?".
    public var headline: String
    public var heavy: [InsightsChat]
    public var models: [InsightsShare]
    public var projects: [InsightsShare]
    /// Every token sent and received, unweighted.
    public var tokens: Int
    public var weighted: Int

    public init(bars: [InsightsBar], headline: String, heavy: [InsightsChat], models: [InsightsShare], projects: [InsightsShare], tokens: Int, weighted: Int) {
        self.bars = bars
        self.headline = headline
        self.heavy = heavy
        self.models = models
        self.projects = projects
        self.tokens = tokens
        self.weighted = weighted
    }

    enum CodingKeys: String, CodingKey {
        case bars
        case headline
        case heavy
        case models
        case projects
        case tokens
        case weighted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bars = try c.decode([InsightsBar].self, forKey: .bars)
        headline = try c.decode(String.self, forKey: .headline)
        heavy = try c.decode([InsightsChat].self, forKey: .heavy)
        models = try c.decode([InsightsShare].self, forKey: .models)
        projects = try c.decode([InsightsShare].self, forKey: .projects)
        tokens = try c.decode(Int.self, forKey: .tokens)
        weighted = try c.decode(Int.self, forKey: .weighted)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(bars, forKey: .bars)
        try c.encode(headline, forKey: .headline)
        try c.encode(heavy, forKey: .heavy)
        try c.encode(models, forKey: .models)
        try c.encode(projects, forKey: .projects)
        try c.encode(tokens, forKey: .tokens)
        try c.encode(weighted, forKey: .weighted)
    }
}
