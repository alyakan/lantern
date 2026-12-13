// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The one project the Mac's sidebar shows on its own (its One project): the phone shows only its chats, under a banner in `color`.
public struct RemoteSingle: Codable, Sendable, Hashable {
    /// The colour the Mac gives it, "#rrggbb" (None from a window that didn't say).
    public var color: String?
    /// The folder's name: the chats whose `project` is this are the project's.
    public var name: String
    /// The project's folder, as RemoteProject's `id` (what Request::SetSingle names).
    public var project: String

    public init(color: String? = nil, name: String, project: String) {
        self.color = color
        self.name = name
        self.project = project
    }

    enum CodingKeys: String, CodingKey {
        case color
        case name
        case project
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        color = try c.decodeIfPresent(String.self, forKey: .color)
        name = try c.decode(String.self, forKey: .name)
        project = try c.decode(String.self, forKey: .project)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encode(name, forKey: .name)
        try c.encode(project, forKey: .project)
    }
}
