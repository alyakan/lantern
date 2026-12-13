// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A change waiting for a chat, as the Mac's window holds it: when it is made, what it is in words ("Auto, Step by step"), and
/// what it puts the chat on, so a phone shows the new value with the setting it changes.
public struct RemotePending: Codable, Sendable, Hashable {
    public var permissions: RemotePermissions?
    public var preset: String?
    public var text: String
    public var when: RemoteWhen
    public var workflow: RemoteWorkflow?

    public init(permissions: RemotePermissions? = nil, preset: String? = nil, text: String, when: RemoteWhen, workflow: RemoteWorkflow? = nil) {
        self.permissions = permissions
        self.preset = preset
        self.text = text
        self.when = when
        self.workflow = workflow
    }

    enum CodingKeys: String, CodingKey {
        case permissions
        case preset
        case text
        case when
        case workflow
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        permissions = try c.decodeIfPresent(RemotePermissions.self, forKey: .permissions)
        preset = try c.decodeIfPresent(String.self, forKey: .preset)
        text = try c.decode(String.self, forKey: .text)
        when = try c.decode(RemoteWhen.self, forKey: .when)
        workflow = try c.decodeIfPresent(RemoteWorkflow.self, forKey: .workflow)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(permissions, forKey: .permissions)
        try c.encodeIfPresent(preset, forKey: .preset)
        try c.encode(text, forKey: .text)
        try c.encode(when, forKey: .when)
        try c.encodeIfPresent(workflow, forKey: .workflow)
    }
}
