// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One chat in the phone's list.
public struct RemoteChat: Codable, Sendable, Hashable {
    /// The id of the Claude account the chat runs on, one of Controls' `accounts`. None for the default login, for a chat on another
    /// provider, and from a Mac that doesn't say.
    public var account: String?
    public var activeAt: Int
    public var lastSeq: Int
    /// For a team's agent: the slot of the Lead it reports to, which the phone lists it under. None for any other chat, and from a
    /// Mac that doesn't say.
    public var lead: String?
    /// A change to its settings that waits for it (made while it worked): None when there is none, and from a Mac that doesn't say.
    public var pending: RemotePending?
    /// Ask or Auto, as the Mac's window says it is (None until it has said).
    public var permissions: RemotePermissions?
    /// The id of the preset (which models do what) the chat runs on, one of Controls' presets (None until the window has said).
    public var preset: String?
    /// One short line for the chat's row: the tool it is in while it works, else the last thing it said (None until it has done
    /// either, and from a Mac that doesn't say).
    public var preview: String?
    /// The project's folder name (not its whole path).
    public var project: String?
    /// The colour the Mac's window gives the chat's project, "#rrggbb": the phone shows the same (None from a Mac that doesn't say).
    public var projectColor: String?
    /// What the chat runs on when that isn't Claude Code ("Codex", an endpoint's name), as the Mac's window says. None for a Claude chat,
    /// and from a Mac that doesn't say.
    public var provider: String?
    /// For a team's agent: its role as the Mac names it ("Reviewer"). None when it has none.
    public var role: String?
    public var slot: String
    public var status: ChatStatus
    public var title: String?
    /// Chat, Step by step or Team, as the Mac's window says (None until it has, or from a Mac that doesn't).
    public var workflow: RemoteWorkflow?

    public init(account: String? = nil, activeAt: Int, lastSeq: Int, lead: String? = nil, pending: RemotePending? = nil, permissions: RemotePermissions? = nil, preset: String? = nil, preview: String? = nil, project: String? = nil, projectColor: String? = nil, provider: String? = nil, role: String? = nil, slot: String, status: ChatStatus, title: String? = nil, workflow: RemoteWorkflow? = nil) {
        self.account = account
        self.activeAt = activeAt
        self.lastSeq = lastSeq
        self.lead = lead
        self.pending = pending
        self.permissions = permissions
        self.preset = preset
        self.preview = preview
        self.project = project
        self.projectColor = projectColor
        self.provider = provider
        self.role = role
        self.slot = slot
        self.status = status
        self.title = title
        self.workflow = workflow
    }

    enum CodingKeys: String, CodingKey {
        case account
        case activeAt = "active_at"
        case lastSeq = "last_seq"
        case lead
        case pending
        case permissions
        case preset
        case preview
        case project
        case projectColor = "project_color"
        case provider
        case role
        case slot
        case status
        case title
        case workflow
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        account = try c.decodeIfPresent(String.self, forKey: .account)
        activeAt = try c.decode(Int.self, forKey: .activeAt)
        lastSeq = try c.decode(Int.self, forKey: .lastSeq)
        lead = try c.decodeIfPresent(String.self, forKey: .lead)
        pending = try c.decodeIfPresent(RemotePending.self, forKey: .pending)
        permissions = try c.decodeIfPresent(RemotePermissions.self, forKey: .permissions)
        preset = try c.decodeIfPresent(String.self, forKey: .preset)
        preview = try c.decodeIfPresent(String.self, forKey: .preview)
        project = try c.decodeIfPresent(String.self, forKey: .project)
        projectColor = try c.decodeIfPresent(String.self, forKey: .projectColor)
        provider = try c.decodeIfPresent(String.self, forKey: .provider)
        role = try c.decodeIfPresent(String.self, forKey: .role)
        slot = try c.decode(String.self, forKey: .slot)
        status = try c.decode(ChatStatus.self, forKey: .status)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        workflow = try c.decodeIfPresent(RemoteWorkflow.self, forKey: .workflow)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(account, forKey: .account)
        try c.encode(activeAt, forKey: .activeAt)
        try c.encode(lastSeq, forKey: .lastSeq)
        try c.encodeIfPresent(lead, forKey: .lead)
        try c.encodeIfPresent(pending, forKey: .pending)
        try c.encodeIfPresent(permissions, forKey: .permissions)
        try c.encodeIfPresent(preset, forKey: .preset)
        try c.encodeIfPresent(preview, forKey: .preview)
        try c.encodeIfPresent(project, forKey: .project)
        try c.encodeIfPresent(projectColor, forKey: .projectColor)
        try c.encodeIfPresent(provider, forKey: .provider)
        try c.encodeIfPresent(role, forKey: .role)
        try c.encode(slot, forKey: .slot)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(workflow, forKey: .workflow)
    }
}
