// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A thread's branch as the coordinator proposed it for merging. `state`: "open" (waiting on the user), "merged" or "declined".
public struct RemoteThreadMerge: Codable, Sendable, Hashable {
    public var commits: Int
    public var files: [RemoteThreadFile]
    public var into: String
    public var state: String
    public var summary: String
    /// What Lantern's own run of the project's tests says of the branch, as the Mac's merge card knows it.
    public var tests: RemoteMergeTests?
    /// Names this very proposal (the branch it goes into and what it showed): ApproveThreadMerge sends it back, and the Mac says no
    /// to a proposal that was made again since.
    public var token: String
    public var uncommitted: Int
    /// What the coordinator's reviewer found, when it said (a line or two).
    public var verdict: String?

    public init(commits: Int, files: [RemoteThreadFile], into: String, state: String, summary: String, tests: RemoteMergeTests? = nil, token: String, uncommitted: Int, verdict: String? = nil) {
        self.commits = commits
        self.files = files
        self.into = into
        self.state = state
        self.summary = summary
        self.tests = tests
        self.token = token
        self.uncommitted = uncommitted
        self.verdict = verdict
    }

    enum CodingKeys: String, CodingKey {
        case commits
        case files
        case into
        case state
        case summary
        case tests
        case token
        case uncommitted
        case verdict
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        commits = try c.decode(Int.self, forKey: .commits)
        files = try c.decode([RemoteThreadFile].self, forKey: .files)
        into = try c.decode(String.self, forKey: .into)
        state = try c.decode(String.self, forKey: .state)
        summary = try c.decode(String.self, forKey: .summary)
        tests = try c.decodeIfPresent(RemoteMergeTests.self, forKey: .tests)
        token = try c.decode(String.self, forKey: .token)
        uncommitted = try c.decode(Int.self, forKey: .uncommitted)
        verdict = try c.decodeIfPresent(String.self, forKey: .verdict)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(commits, forKey: .commits)
        try c.encode(files, forKey: .files)
        try c.encode(into, forKey: .into)
        try c.encode(state, forKey: .state)
        try c.encode(summary, forKey: .summary)
        try c.encodeIfPresent(tests, forKey: .tests)
        try c.encode(token, forKey: .token)
        try c.encode(uncommitted, forKey: .uncommitted)
        try c.encodeIfPresent(verdict, forKey: .verdict)
    }
}
