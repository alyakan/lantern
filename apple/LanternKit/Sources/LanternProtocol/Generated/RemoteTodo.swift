// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One line of the plan Claude keeps. `status`: "pending", "in_progress" or "completed".
public struct RemoteTodo: Codable, Sendable, Hashable {
    public var activeForm: String
    public var content: String
    public var status: String

    public init(activeForm: String, content: String, status: String) {
        self.activeForm = activeForm
        self.content = content
        self.status = status
    }

    enum CodingKeys: String, CodingKey {
        case activeForm = "active_form"
        case content
        case status
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        activeForm = try c.decode(String.self, forKey: .activeForm)
        content = try c.decode(String.self, forKey: .content)
        status = try c.decode(String.self, forKey: .status)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(activeForm, forKey: .activeForm)
        try c.encode(content, forKey: .content)
        try c.encode(status, forKey: .status)
    }
}
