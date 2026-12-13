// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What closing an agent would throw away, for the question a phone asks before it closes a team's chat (Request::CloseCheck).
public struct RemoteAgentLoss: Codable, Sendable, Hashable {
    /// The agent's slot (what Close's `agreed` is keyed by).
    public var slot: String
    /// Files changed in its worktree and not committed.
    public var uncommitted: Int
    /// Commits on its branch that aren't merged where it started from.
    public var unmergedCommits: Int
    /// It has a worktree of its own to remove (an agent in the Lead's folder is only stopped).
    public var worktree: Bool

    public init(slot: String, uncommitted: Int, unmergedCommits: Int, worktree: Bool) {
        self.slot = slot
        self.uncommitted = uncommitted
        self.unmergedCommits = unmergedCommits
        self.worktree = worktree
    }

    enum CodingKeys: String, CodingKey {
        case slot
        case uncommitted
        case unmergedCommits = "unmerged_commits"
        case worktree
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slot = try c.decode(String.self, forKey: .slot)
        uncommitted = try c.decode(Int.self, forKey: .uncommitted)
        unmergedCommits = try c.decode(Int.self, forKey: .unmergedCommits)
        worktree = try c.decode(Bool.self, forKey: .worktree)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(slot, forKey: .slot)
        try c.encode(uncommitted, forKey: .uncommitted)
        try c.encode(unmergedCommits, forKey: .unmergedCommits)
        try c.encode(worktree, forKey: .worktree)
    }
}
