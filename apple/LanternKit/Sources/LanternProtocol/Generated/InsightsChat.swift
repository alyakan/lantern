// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One of the chats that cost the most, and why when it is plain ("410k context", "6 agents").
public struct InsightsChat: Codable, Sendable, Hashable {
    public var project: String
    public var title: String
    public var weighted: Int
    public var why: String?

    public init(project: String, title: String, weighted: Int, why: String? = nil) {
        self.project = project
        self.title = title
        self.weighted = weighted
        self.why = why
    }

    enum CodingKeys: String, CodingKey {
        case project
        case title
        case weighted
        case why
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        project = try c.decode(String.self, forKey: .project)
        title = try c.decode(String.self, forKey: .title)
        weighted = try c.decode(Int.self, forKey: .weighted)
        why = try c.decodeIfPresent(String.self, forKey: .why)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(project, forKey: .project)
        try c.encode(title, forKey: .title)
        try c.encode(weighted, forKey: .weighted)
        try c.encodeIfPresent(why, forKey: .why)
    }
}
