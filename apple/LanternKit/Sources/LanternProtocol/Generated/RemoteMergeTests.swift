// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Lantern's own test run for a thread's merge (not the counts the thread reported: those are RemoteThreadTests).
public struct RemoteMergeTests: Codable, Sendable, Hashable {
    /// What the Mac's Merge button asks "merge anyway?" over: "running" or "failed" (a run on this very branch that did not pass); none
    /// when it merges with no question. ApproveThreadMerge's `confirmed` must say yes to merge over either.
    public var confirm: String?
    public var failed: Int?
    /// How the last finished run went: "passed", "failed" or "timed_out"; none if it never ran.
    public var last: String?
    public var passed: Int?
    /// A run is going now.
    public var running: Bool
    /// The branch (or its loose work) isn't what it was when that run ended.
    public var stale: Bool

    public init(confirm: String? = nil, failed: Int? = nil, last: String? = nil, passed: Int? = nil, running: Bool, stale: Bool) {
        self.confirm = confirm
        self.failed = failed
        self.last = last
        self.passed = passed
        self.running = running
        self.stale = stale
    }

    enum CodingKeys: String, CodingKey {
        case confirm
        case failed
        case last
        case passed
        case running
        case stale
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        confirm = try c.decodeIfPresent(String.self, forKey: .confirm)
        failed = try c.decodeIfPresent(Int.self, forKey: .failed)
        last = try c.decodeIfPresent(String.self, forKey: .last)
        passed = try c.decodeIfPresent(Int.self, forKey: .passed)
        running = try c.decode(Bool.self, forKey: .running)
        stale = try c.decode(Bool.self, forKey: .stale)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(confirm, forKey: .confirm)
        try c.encodeIfPresent(failed, forKey: .failed)
        try c.encodeIfPresent(last, forKey: .last)
        try c.encodeIfPresent(passed, forKey: .passed)
        try c.encode(running, forKey: .running)
        try c.encode(stale, forKey: .stale)
    }
}
