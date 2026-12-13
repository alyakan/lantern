// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A past chat a Desk's search found.
public struct RemoteDeskHit: Codable, Sendable, Hashable {
    public var project: String
    /// The open chat it is, when it is open (a phone opens only those).
    public var slot: String?
    /// Where it says it, a line.
    public var snippet: String
    public var title: String
    public var updatedMs: Int

    public init(project: String, slot: String? = nil, snippet: String, title: String, updatedMs: Int) {
        self.project = project
        self.slot = slot
        self.snippet = snippet
        self.title = title
        self.updatedMs = updatedMs
    }

    enum CodingKeys: String, CodingKey {
        case project
        case slot
        case snippet
        case title
        case updatedMs = "updated_ms"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        project = try c.decode(String.self, forKey: .project)
        slot = try c.decodeIfPresent(String.self, forKey: .slot)
        snippet = try c.decode(String.self, forKey: .snippet)
        title = try c.decode(String.self, forKey: .title)
        updatedMs = try c.decode(Int.self, forKey: .updatedMs)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(project, forKey: .project)
        try c.encodeIfPresent(slot, forKey: .slot)
        try c.encode(snippet, forKey: .snippet)
        try c.encode(title, forKey: .title)
        try c.encode(updatedMs, forKey: .updatedMs)
    }
}
