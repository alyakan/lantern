// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One chat in the phone's list.
public struct RemoteChat: Codable, Sendable, Hashable {
    /// The id of the Claude account the chat runs on, one of Controls' `accounts`. None for the default login, for a chat on another
    /// provider, and from a Mac that doesn't say.
    public var account: String?
    public var activeAt: Int
    /// On a coordinator (a Lead): its "Let it answer its threads' approvals" switch is on. Left out when it is off, and from a Mac that
    /// doesn't say (one whose Welcome lacks "answerapprovals").
    public var answersApprovals: Bool?
    /// It has had its cap of automatic turns in a row: its threads' notes wait until the user says Continue
    /// (`ContinueAutoTurns`) or writes to it. Only from a Mac whose Welcome lists "autoturns".
    public var autoPaused: Bool?
    /// This chat is its project's coordinator. Left out when it isn't, and from a Mac that doesn't say.
    public var coordinator: Bool?
    /// Its session ended on its own, not because the user stopped it (the Mac shows an error banner). Left out when it didn't.
    public var failed: Bool?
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
    /// What `preview` is: the name of the tool when it is that tool's step ("Bash", "mcp__x__y"), never its arguments (the phone then
    /// says what the tool does in words and shows none of the step); "" when it is the chat's own words or the hub's ("Thinking"). None
    /// when there is no preview, and from a Mac that doesn't say.
    public var previewTool: String?
    /// For a thread, from a Mac whose Welcome lists "threadexperience": how far its own checklist has got and what it waits on.
    public var progress: RemoteThreadProgress?
    /// The project's folder name (not its whole path).
    public var project: String?
    /// The colour the Mac's window gives the chat's project, "#rrggbb": the phone shows the same (None from a Mac that doesn't say).
    public var projectColor: String?
    /// What the chat runs on when that isn't Claude Code ("Codex", an endpoint's name), as the Mac's window says. None for a Claude chat,
    /// and from a Mac that doesn't say.
    public var provider: String?
    /// A thread whose merge proposal waits for the user (the merge itself is approved on the Mac). Left out when it doesn't.
    public var readyToMerge: Bool?
    /// A thread the user marked done on the Mac. Left out when it isn't.
    public var resolved: Bool?
    /// For a team's agent: its role as the Mac names it ("Reviewer"). None when it has none.
    public var role: String?
    /// The chat's conversation (Claude's session id), which stays the same when Lantern restarts and the chat comes back, while
    /// its slot is named afresh: a message a phone held for the chat finds it again by this. Left out when it isn't known yet
    /// (a chat that hasn't answered anything), and from a Mac that doesn't say.
    public var session: String?
    public var slot: String
    public var status: ChatStatus
    /// On a coordinator (a Lead): the threads it suggested that wait for the user to start or dismiss. Left out when there are none.
    public var suggestions: [RemoteThreadSuggestion]?
    public var title: String?
    /// Chat, Step by step or Team, as the Mac's window says (None until it has, or from a Mac that doesn't).
    public var workflow: RemoteWorkflow?

    public init(account: String? = nil, activeAt: Int, answersApprovals: Bool? = nil, autoPaused: Bool? = nil, coordinator: Bool? = nil, failed: Bool? = nil, lastSeq: Int, lead: String? = nil, pending: RemotePending? = nil, permissions: RemotePermissions? = nil, preset: String? = nil, preview: String? = nil, previewTool: String? = nil, progress: RemoteThreadProgress? = nil, project: String? = nil, projectColor: String? = nil, provider: String? = nil, readyToMerge: Bool? = nil, resolved: Bool? = nil, role: String? = nil, session: String? = nil, slot: String, status: ChatStatus, suggestions: [RemoteThreadSuggestion]? = nil, title: String? = nil, workflow: RemoteWorkflow? = nil) {
        self.account = account
        self.activeAt = activeAt
        self.answersApprovals = answersApprovals
        self.autoPaused = autoPaused
        self.coordinator = coordinator
        self.failed = failed
        self.lastSeq = lastSeq
        self.lead = lead
        self.pending = pending
        self.permissions = permissions
        self.preset = preset
        self.preview = preview
        self.previewTool = previewTool
        self.progress = progress
        self.project = project
        self.projectColor = projectColor
        self.provider = provider
        self.readyToMerge = readyToMerge
        self.resolved = resolved
        self.role = role
        self.session = session
        self.slot = slot
        self.status = status
        self.suggestions = suggestions
        self.title = title
        self.workflow = workflow
    }

    enum CodingKeys: String, CodingKey {
        case account
        case activeAt = "active_at"
        case answersApprovals = "answers_approvals"
        case autoPaused = "auto_paused"
        case coordinator
        case failed
        case lastSeq = "last_seq"
        case lead
        case pending
        case permissions
        case preset
        case preview
        case previewTool = "preview_tool"
        case progress
        case project
        case projectColor = "project_color"
        case provider
        case readyToMerge = "ready_to_merge"
        case resolved
        case role
        case session
        case slot
        case status
        case suggestions
        case title
        case workflow
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        account = try c.decodeIfPresent(String.self, forKey: .account)
        activeAt = try c.decode(Int.self, forKey: .activeAt)
        answersApprovals = try c.decodeIfPresent(Bool.self, forKey: .answersApprovals)
        autoPaused = try c.decodeIfPresent(Bool.self, forKey: .autoPaused)
        coordinator = try c.decodeIfPresent(Bool.self, forKey: .coordinator)
        failed = try c.decodeIfPresent(Bool.self, forKey: .failed)
        lastSeq = try c.decode(Int.self, forKey: .lastSeq)
        lead = try c.decodeIfPresent(String.self, forKey: .lead)
        pending = try c.decodeIfPresent(RemotePending.self, forKey: .pending)
        permissions = try c.decodeIfPresent(RemotePermissions.self, forKey: .permissions)
        preset = try c.decodeIfPresent(String.self, forKey: .preset)
        preview = try c.decodeIfPresent(String.self, forKey: .preview)
        previewTool = try c.decodeIfPresent(String.self, forKey: .previewTool)
        progress = try c.decodeIfPresent(RemoteThreadProgress.self, forKey: .progress)
        project = try c.decodeIfPresent(String.self, forKey: .project)
        projectColor = try c.decodeIfPresent(String.self, forKey: .projectColor)
        provider = try c.decodeIfPresent(String.self, forKey: .provider)
        readyToMerge = try c.decodeIfPresent(Bool.self, forKey: .readyToMerge)
        resolved = try c.decodeIfPresent(Bool.self, forKey: .resolved)
        role = try c.decodeIfPresent(String.self, forKey: .role)
        session = try c.decodeIfPresent(String.self, forKey: .session)
        slot = try c.decode(String.self, forKey: .slot)
        status = try c.decode(ChatStatus.self, forKey: .status)
        suggestions = try c.decodeIfPresent([RemoteThreadSuggestion].self, forKey: .suggestions)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        workflow = try c.decodeIfPresent(RemoteWorkflow.self, forKey: .workflow)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(account, forKey: .account)
        try c.encode(activeAt, forKey: .activeAt)
        try c.encodeIfPresent(answersApprovals, forKey: .answersApprovals)
        try c.encodeIfPresent(autoPaused, forKey: .autoPaused)
        try c.encodeIfPresent(coordinator, forKey: .coordinator)
        try c.encodeIfPresent(failed, forKey: .failed)
        try c.encode(lastSeq, forKey: .lastSeq)
        try c.encodeIfPresent(lead, forKey: .lead)
        try c.encodeIfPresent(pending, forKey: .pending)
        try c.encodeIfPresent(permissions, forKey: .permissions)
        try c.encodeIfPresent(preset, forKey: .preset)
        try c.encodeIfPresent(preview, forKey: .preview)
        try c.encodeIfPresent(previewTool, forKey: .previewTool)
        try c.encodeIfPresent(progress, forKey: .progress)
        try c.encodeIfPresent(project, forKey: .project)
        try c.encodeIfPresent(projectColor, forKey: .projectColor)
        try c.encodeIfPresent(provider, forKey: .provider)
        try c.encodeIfPresent(readyToMerge, forKey: .readyToMerge)
        try c.encodeIfPresent(resolved, forKey: .resolved)
        try c.encodeIfPresent(role, forKey: .role)
        try c.encodeIfPresent(session, forKey: .session)
        try c.encode(slot, forKey: .slot)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(suggestions, forKey: .suggestions)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(workflow, forKey: .workflow)
    }
}
