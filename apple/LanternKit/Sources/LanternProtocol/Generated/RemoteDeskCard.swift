// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// An answer that finished, in one of a Desk's chats.
public struct RemoteDeskCard: Codable, Sendable, Hashable {
    /// What was said to start it, on one line; `auto`: by Claude going on by itself, not by the user.
    public var asked: String
    /// When what started it was sent (ms), when known.
    public var at: Int?
    public var auto: Bool
    public var desk: String
    public var key: String
    /// "done", "failed" or "stopped".
    public var outcome: String
    /// The project (and the team, for a team's Lead).
    public var project: String
    /// The start of Claude's last words in it.
    public var said: String
    public var slot: String
    public var title: String

    public init(asked: String, at: Int? = nil, auto: Bool, desk: String, key: String, outcome: String, project: String, said: String, slot: String, title: String) {
        self.asked = asked
        self.at = at
        self.auto = auto
        self.desk = desk
        self.key = key
        self.outcome = outcome
        self.project = project
        self.said = said
        self.slot = slot
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case asked
        case at
        case auto
        case desk
        case key
        case outcome
        case project
        case said
        case slot
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        asked = try c.decode(String.self, forKey: .asked)
        at = try c.decodeIfPresent(Int.self, forKey: .at)
        auto = try c.decode(Bool.self, forKey: .auto)
        desk = try c.decode(String.self, forKey: .desk)
        key = try c.decode(String.self, forKey: .key)
        outcome = try c.decode(String.self, forKey: .outcome)
        project = try c.decode(String.self, forKey: .project)
        said = try c.decode(String.self, forKey: .said)
        slot = try c.decode(String.self, forKey: .slot)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(asked, forKey: .asked)
        try c.encodeIfPresent(at, forKey: .at)
        try c.encode(auto, forKey: .auto)
        try c.encode(desk, forKey: .desk)
        try c.encode(key, forKey: .key)
        try c.encode(outcome, forKey: .outcome)
        try c.encode(project, forKey: .project)
        try c.encode(said, forKey: .said)
        try c.encode(slot, forKey: .slot)
        try c.encode(title, forKey: .title)
    }
}
