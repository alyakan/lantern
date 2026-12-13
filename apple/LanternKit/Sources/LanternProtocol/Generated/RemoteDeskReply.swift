// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What came back from the chat a phone's Desk message went to (the answer to Request::DeskReply). `done` false: its turn hasn't
/// finished yet. `off`: the chat runs on another provider than Claude, so nothing said there is summed up. `summary`: a sentence
/// or two (None with `error` when it couldn't be made); `full`: Claude's last words in the turn, for "Show full answer".
public struct RemoteDeskReply: Codable, Sendable, Hashable {
    public var done: Bool
    public var error: String?
    public var failed: Bool
    public var full: String
    public var off: Bool
    public var summary: String?

    public init(done: Bool, error: String? = nil, failed: Bool, full: String, off: Bool, summary: String? = nil) {
        self.done = done
        self.error = error
        self.failed = failed
        self.full = full
        self.off = off
        self.summary = summary
    }

    enum CodingKeys: String, CodingKey {
        case done
        case error
        case failed
        case full
        case off
        case summary
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        done = try c.decode(Bool.self, forKey: .done)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        failed = try c.decode(Bool.self, forKey: .failed)
        full = try c.decode(String.self, forKey: .full)
        off = try c.decode(Bool.self, forKey: .off)
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(done, forKey: .done)
        try c.encodeIfPresent(error, forKey: .error)
        try c.encode(failed, forKey: .failed)
        try c.encode(full, forKey: .full)
        try c.encode(off, forKey: .off)
        try c.encodeIfPresent(summary, forKey: .summary)
    }
}
