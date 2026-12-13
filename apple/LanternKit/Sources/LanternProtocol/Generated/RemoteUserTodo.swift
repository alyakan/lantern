// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One of the user's to-dos. `due_date` is "YYYY-MM-DD" and `due_time` "HH:MM", the Mac's local time; `overdue` is the Mac's
/// word for it now.
public struct RemoteUserTodo: Codable, Sendable, Hashable {
    /// Claude added it (open) or ticked it (done).
    public var byClaude: Bool
    public var done: Bool
    public var dueDate: String?
    public var dueTime: String?
    public var id: String
    public var note: String?
    public var overdue: Bool
    public var snoozedUntil: Int?
    public var title: String

    public init(byClaude: Bool, done: Bool, dueDate: String? = nil, dueTime: String? = nil, id: String, note: String? = nil, overdue: Bool, snoozedUntil: Int? = nil, title: String) {
        self.byClaude = byClaude
        self.done = done
        self.dueDate = dueDate
        self.dueTime = dueTime
        self.id = id
        self.note = note
        self.overdue = overdue
        self.snoozedUntil = snoozedUntil
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case byClaude = "by_claude"
        case done
        case dueDate = "due_date"
        case dueTime = "due_time"
        case id
        case note
        case overdue
        case snoozedUntil = "snoozed_until"
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        byClaude = try c.decode(Bool.self, forKey: .byClaude)
        done = try c.decode(Bool.self, forKey: .done)
        dueDate = try c.decodeIfPresent(String.self, forKey: .dueDate)
        dueTime = try c.decodeIfPresent(String.self, forKey: .dueTime)
        id = try c.decode(String.self, forKey: .id)
        note = try c.decodeIfPresent(String.self, forKey: .note)
        overdue = try c.decode(Bool.self, forKey: .overdue)
        snoozedUntil = try c.decodeIfPresent(Int.self, forKey: .snoozedUntil)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(byClaude, forKey: .byClaude)
        try c.encode(done, forKey: .done)
        try c.encodeIfPresent(dueDate, forKey: .dueDate)
        try c.encodeIfPresent(dueTime, forKey: .dueTime)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(note, forKey: .note)
        try c.encode(overdue, forKey: .overdue)
        try c.encodeIfPresent(snoozedUntil, forKey: .snoozedUntil)
        try c.encode(title, forKey: .title)
    }
}
