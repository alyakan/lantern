// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One Desk: a named set of projects, with their open chats.
public struct RemoteDeskInfo: Codable, Sendable, Hashable {
    public var id: String
    public var name: String
    /// The projects a message on it may start a chat in (`id` is the folder, as Projects gives it).
    public var projects: [RemoteProject]
    /// The open chats on it.
    public var slots: [String]

    public init(id: String, name: String, projects: [RemoteProject], slots: [String]) {
        self.id = id
        self.name = name
        self.projects = projects
        self.slots = slots
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case projects
        case slots
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        projects = try c.decode([RemoteProject].self, forKey: .projects)
        slots = try c.decode([String].self, forKey: .slots)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(projects, forKey: .projects)
        try c.encode(slots, forKey: .slots)
    }
}
