// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a suggestion would do if the user chose it.
public enum SuggestionTarget: Codable, Sendable, Hashable {
    /// Send `message` to an open chat.
    case `continue`(Continue)
    /// Start a chat in a project (a Projects id) with `message`.
    case newChat(NewChat)
    /// A `kind` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Continue: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct NewChat: Codable, Sendable, Hashable {
        public var project: String
        public var projectName: String

        public init(project: String, projectName: String) {
            self.project = project
            self.projectName = projectName
        }

        enum CodingKeys: String, CodingKey {
            case project
            case projectName = "project_name"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            project = try c.decode(String.self, forKey: .project)
            projectName = try c.decode(String.self, forKey: .projectName)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(project, forKey: .project)
            try c.encode(projectName, forKey: .projectName)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "kind"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "continue": self = .`continue`(try Continue(from: decoder))
        case "new_chat": self = .newChat(try NewChat(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .`continue`(payload):
            try c.encode("continue", forKey: .tag)
            try payload.encode(to: encoder)
        case let .newChat(payload):
            try c.encode("new_chat", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
