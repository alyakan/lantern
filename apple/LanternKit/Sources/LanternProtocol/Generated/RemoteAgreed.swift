// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a person agreed to lose when they closed an agent from a phone: CloseCheck's numbers, as they were shown.
public struct RemoteAgreed: Codable, Sendable, Hashable {
    public var uncommitted: Int
    public var unmergedCommits: Int

    public init(uncommitted: Int, unmergedCommits: Int) {
        self.uncommitted = uncommitted
        self.unmergedCommits = unmergedCommits
    }

    enum CodingKeys: String, CodingKey {
        case uncommitted
        case unmergedCommits = "unmerged_commits"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        uncommitted = try c.decode(Int.self, forKey: .uncommitted)
        unmergedCommits = try c.decode(Int.self, forKey: .unmergedCommits)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(uncommitted, forKey: .uncommitted)
        try c.encode(unmergedCommits, forKey: .unmergedCommits)
    }
}
