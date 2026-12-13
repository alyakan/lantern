// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The user's own to-dos for one project, kept on the Mac (see todos.rs). `project` is the key a reminder names and the phone
/// sends back; `name` is the project's folder name.
public struct RemoteUserTodos: Codable, Sendable, Hashable {
    public var items: [RemoteUserTodo]
    public var name: String
    public var project: String

    public init(items: [RemoteUserTodo], name: String, project: String) {
        self.items = items
        self.name = name
        self.project = project
    }

    enum CodingKeys: String, CodingKey {
        case items
        case name
        case project
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decode([RemoteUserTodo].self, forKey: .items)
        name = try c.decode(String.self, forKey: .name)
        project = try c.decode(String.self, forKey: .project)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(items, forKey: .items)
        try c.encode(name, forKey: .name)
        try c.encode(project, forKey: .project)
    }
}
