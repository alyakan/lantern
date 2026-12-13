// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A chat's project's pull requests, as the Mac's Pull requests tab lays them out (the window builds it, from the same code): yours,
/// those quiet for over a month, and the reviews asked of you. `empty` says why there is nothing (gh missing or logged out, not on
/// GitHub), and is None when there is a list, even an empty one.
public struct RemotePulls: Codable, Sendable, Hashable {
    public var empty: String?
    /// "owner/name" on GitHub.
    public var github: String?
    public var sections: [RemotePullSection]

    public init(empty: String? = nil, github: String? = nil, sections: [RemotePullSection]) {
        self.empty = empty
        self.github = github
        self.sections = sections
    }

    enum CodingKeys: String, CodingKey {
        case empty
        case github
        case sections
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        empty = try c.decodeIfPresent(String.self, forKey: .empty)
        github = try c.decodeIfPresent(String.self, forKey: .github)
        sections = try c.decode([RemotePullSection].self, forKey: .sections)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(empty, forKey: .empty)
        try c.encodeIfPresent(github, forKey: .github)
        try c.encode(sections, forKey: .sections)
    }
}
