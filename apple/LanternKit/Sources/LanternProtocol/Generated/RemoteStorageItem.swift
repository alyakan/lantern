// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One item of the Mac's storage a phone may clear, as it is shown: no path, only what the user needs to decide. The phone sends
/// the ids back to clear them, and the Mac clears only those it still finds safe (see storage/phone.rs).
public struct RemoteStorageItem: Codable, Sendable, Hashable {
    public var bytes: Int
    public var id: String
    /// "worktree", "build_output", "cache" or "simulator".
    public var kind: String
    public var name: String
    /// What it is, and how it comes back if it is cleared.
    public var note: String
    /// It goes to the Trash, so it takes no space back until the Trash is emptied.
    public var toTrash: Bool

    public init(bytes: Int, id: String, kind: String, name: String, note: String, toTrash: Bool) {
        self.bytes = bytes
        self.id = id
        self.kind = kind
        self.name = name
        self.note = note
        self.toTrash = toTrash
    }

    enum CodingKeys: String, CodingKey {
        case bytes
        case id
        case kind
        case name
        case note
        case toTrash = "to_trash"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bytes = try c.decode(Int.self, forKey: .bytes)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(String.self, forKey: .kind)
        name = try c.decode(String.self, forKey: .name)
        note = try c.decode(String.self, forKey: .note)
        toTrash = try c.decode(Bool.self, forKey: .toTrash)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(bytes, forKey: .bytes)
        try c.encode(id, forKey: .id)
        try c.encode(kind, forKey: .kind)
        try c.encode(name, forKey: .name)
        try c.encode(note, forKey: .note)
        try c.encode(toTrash, forKey: .toTrash)
    }
}
