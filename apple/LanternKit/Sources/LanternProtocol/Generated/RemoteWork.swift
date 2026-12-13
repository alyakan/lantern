// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Your work as the Mac's window has it (see remote/work.rs): every piece of the user's work, from an issue or branch to its release, and
/// the step each waits on. The window works it out (git, GitHub and Linear are asked on the Mac); the phone only shows it.
public struct RemoteWork: Codable, Sendable, Hashable {
    /// Repositories GitHub answered for without saying whose account is the user's: their pull requests can't be told apart, so none is listed.
    public var blind: [String]
    /// Linear is connected: paths start at the issue.
    public var issues: Bool
    /// Blocked first, then what is yours, then the rest, as the Desk lists them.
    public var items: [RemoteWorkItem]
    /// The window has read the repositories it shows: before that (its first answer isn't in, or no project is open) "nothing open" would
    /// only be a guess.
    public var looked: Bool

    public init(blind: [String], issues: Bool, items: [RemoteWorkItem], looked: Bool) {
        self.blind = blind
        self.issues = issues
        self.items = items
        self.looked = looked
    }

    enum CodingKeys: String, CodingKey {
        case blind
        case issues
        case items
        case looked
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        blind = try c.decode([String].self, forKey: .blind)
        issues = try c.decode(Bool.self, forKey: .issues)
        items = try c.decode([RemoteWorkItem].self, forKey: .items)
        looked = try c.decode(Bool.self, forKey: .looked)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(blind, forKey: .blind)
        try c.encode(issues, forKey: .issues)
        try c.encode(items, forKey: .items)
        try c.encode(looked, forKey: .looked)
    }
}
