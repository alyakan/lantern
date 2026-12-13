// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One thing Claude suggests doing next. It only ever fills in a draft the user can change: nothing is sent by itself.
public struct Suggestion: Codable, Sendable, Hashable {
    public var id: String
    /// The draft message, in the user's voice.
    public var message: String
    public var target: SuggestionTarget
    public var title: String
    /// One short sentence: why this.
    public var why: String

    public init(id: String, message: String, target: SuggestionTarget, title: String, why: String) {
        self.id = id
        self.message = message
        self.target = target
        self.title = title
        self.why = why
    }

    enum CodingKeys: String, CodingKey {
        case id
        case message
        case target
        case title
        case why
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        message = try c.decode(String.self, forKey: .message)
        target = try c.decode(SuggestionTarget.self, forKey: .target)
        title = try c.decode(String.self, forKey: .title)
        why = try c.decode(String.self, forKey: .why)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(message, forKey: .message)
        try c.encode(target, forKey: .target)
        try c.encode(title, forKey: .title)
        try c.encode(why, forKey: .why)
    }
}
