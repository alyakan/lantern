// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A Claude account's limits besides the default login's (a chat on it reported them): its name, its five-hour window and its
/// week, for a phone's Usage sheet.
public struct RemoteAccountPlan: Codable, Sendable, Hashable {
    public var id: String
    public var name: String
    public var resetsAt: Int?
    public var used: Double?
    public var weekResetsAt: Int?
    public var weekUsed: Double?

    public init(id: String, name: String, resetsAt: Int? = nil, used: Double? = nil, weekResetsAt: Int? = nil, weekUsed: Double? = nil) {
        self.id = id
        self.name = name
        self.resetsAt = resetsAt
        self.used = used
        self.weekResetsAt = weekResetsAt
        self.weekUsed = weekUsed
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case resetsAt = "resets_at"
        case used
        case weekResetsAt = "week_resets_at"
        case weekUsed = "week_used"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        resetsAt = try c.decodeIfPresent(Int.self, forKey: .resetsAt)
        used = try c.decodeIfPresent(Double.self, forKey: .used)
        weekResetsAt = try c.decodeIfPresent(Int.self, forKey: .weekResetsAt)
        weekUsed = try c.decodeIfPresent(Double.self, forKey: .weekUsed)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(resetsAt, forKey: .resetsAt)
        try c.encodeIfPresent(used, forKey: .used)
        try c.encodeIfPresent(weekResetsAt, forKey: .weekResetsAt)
        try c.encodeIfPresent(weekUsed, forKey: .weekUsed)
    }
}
