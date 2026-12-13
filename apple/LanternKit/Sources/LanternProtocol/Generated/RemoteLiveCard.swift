// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A phone's card on its lock screen, which the Mac keeps right with pushes to Apple.
public struct RemoteLiveCard: Codable, Sendable, Hashable {
    /// The project's name, as the card shows it.
    public var project: String
    /// When the turn it shows began (ms since the epoch).
    public var since: Int
    /// The chat the card is for; empty for a summary card.
    public var slot: String
    /// The card is about every chat (what is working, what needs you, what finished), not one (a Mac that lists
    /// "livesummary"); `slot` and `project` mean nothing then.
    public var summary: Bool?
    /// The card's own push token, as Apple gave it to the phone (hex).
    public var token: String

    public init(project: String, since: Int, slot: String, summary: Bool? = nil, token: String) {
        self.project = project
        self.since = since
        self.slot = slot
        self.summary = summary
        self.token = token
    }

    enum CodingKeys: String, CodingKey {
        case project
        case since
        case slot
        case summary
        case token
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        project = try c.decode(String.self, forKey: .project)
        since = try c.decode(Int.self, forKey: .since)
        slot = try c.decode(String.self, forKey: .slot)
        summary = try c.decodeIfPresent(Bool.self, forKey: .summary)
        token = try c.decode(String.self, forKey: .token)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(project, forKey: .project)
        try c.encode(since, forKey: .since)
        try c.encode(slot, forKey: .slot)
        try c.encodeIfPresent(summary, forKey: .summary)
        try c.encode(token, forKey: .token)
    }
}
