// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a provider can do, which the rest of the app asks instead of assuming it is Claude. Claude Code does all of it;
/// a CLI that lacks one says so here, and what depends on it falls back (see args::worker_mode) or is hidden.
public struct Capabilities: Codable, Sendable, Hashable {
    /// In Auto mode, this chat skips permission checks instead of running a classifier or judge (only for explicitly opted-in gateway endpoints).
    public var autoBypassesPermissions: Bool
    /// It can be the Lead of a team (start agents with Lantern's tools). For now only Claude Code can: a team is built on its Lead.
    public var canLeadTeam: Bool
    /// The model can be switched while the session runs; otherwise a change waits for the next start.
    public var modelSwitchable: Bool
    /// A paired phone can see and answer the provider's approval cards, through the permission bridge or its session protocol.
    /// Providers without this are left out when a phone starts a chat.
    public var phoneApprovals: Bool
    /// It can publish an artifact (a presentation, a diagram, a page) to a link the user can open and share, with a tool of
    /// its own: Claude Code's Artifact tool, which Lantern turns on for its chats (`claude -p` leaves it off).
    public var publishesArtifacts: Bool
    /// Its turns report what they cost in dollars; otherwise only tokens are known.
    public var reportsCostUsd: Bool
    /// It can consult an advisor model.
    public var supportsAdvisor: Bool
    /// It has an auto mode where the CLI itself decides what runs. Without one, a chat on it is never freer than Ask.
    public var supportsAutoMode: Bool
    public var supportsClear: Bool
    public var supportsCompact: Bool
    /// It takes a thinking-effort level.
    public var supportsEffort: Bool
    public var supportsImages: Bool
    /// Lantern's own tools reach it (its MCP server: the Network tab's requests, the orchestra's): a provider without them is
    /// not asked to use them, and the window offers nothing that relies on them.
    public var supportsLanternTools: Bool
    /// It can say what happened in a chat and what's next when the user comes back to it: Claude Code's /recap.
    public var supportsRecap: Bool
    /// It has Claude Code's skills and slash commands.
    public var supportsSkills: Bool

    public init(autoBypassesPermissions: Bool = false, canLeadTeam: Bool, modelSwitchable: Bool, phoneApprovals: Bool, publishesArtifacts: Bool = false, reportsCostUsd: Bool, supportsAdvisor: Bool, supportsAutoMode: Bool, supportsClear: Bool, supportsCompact: Bool, supportsEffort: Bool, supportsImages: Bool, supportsLanternTools: Bool, supportsRecap: Bool = false, supportsSkills: Bool) {
        self.autoBypassesPermissions = autoBypassesPermissions
        self.canLeadTeam = canLeadTeam
        self.modelSwitchable = modelSwitchable
        self.phoneApprovals = phoneApprovals
        self.publishesArtifacts = publishesArtifacts
        self.reportsCostUsd = reportsCostUsd
        self.supportsAdvisor = supportsAdvisor
        self.supportsAutoMode = supportsAutoMode
        self.supportsClear = supportsClear
        self.supportsCompact = supportsCompact
        self.supportsEffort = supportsEffort
        self.supportsImages = supportsImages
        self.supportsLanternTools = supportsLanternTools
        self.supportsRecap = supportsRecap
        self.supportsSkills = supportsSkills
    }

    enum CodingKeys: String, CodingKey {
        case autoBypassesPermissions = "auto_bypasses_permissions"
        case canLeadTeam = "can_lead_team"
        case modelSwitchable = "model_switchable"
        case phoneApprovals = "phone_approvals"
        case publishesArtifacts = "publishes_artifacts"
        case reportsCostUsd = "reports_cost_usd"
        case supportsAdvisor = "supports_advisor"
        case supportsAutoMode = "supports_auto_mode"
        case supportsClear = "supports_clear"
        case supportsCompact = "supports_compact"
        case supportsEffort = "supports_effort"
        case supportsImages = "supports_images"
        case supportsLanternTools = "supports_lantern_tools"
        case supportsRecap = "supports_recap"
        case supportsSkills = "supports_skills"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        autoBypassesPermissions = try c.decodeIfPresent(Bool.self, forKey: .autoBypassesPermissions) ?? false
        canLeadTeam = try c.decode(Bool.self, forKey: .canLeadTeam)
        modelSwitchable = try c.decode(Bool.self, forKey: .modelSwitchable)
        phoneApprovals = try c.decode(Bool.self, forKey: .phoneApprovals)
        publishesArtifacts = try c.decodeIfPresent(Bool.self, forKey: .publishesArtifacts) ?? false
        reportsCostUsd = try c.decode(Bool.self, forKey: .reportsCostUsd)
        supportsAdvisor = try c.decode(Bool.self, forKey: .supportsAdvisor)
        supportsAutoMode = try c.decode(Bool.self, forKey: .supportsAutoMode)
        supportsClear = try c.decode(Bool.self, forKey: .supportsClear)
        supportsCompact = try c.decode(Bool.self, forKey: .supportsCompact)
        supportsEffort = try c.decode(Bool.self, forKey: .supportsEffort)
        supportsImages = try c.decode(Bool.self, forKey: .supportsImages)
        supportsLanternTools = try c.decode(Bool.self, forKey: .supportsLanternTools)
        supportsRecap = try c.decodeIfPresent(Bool.self, forKey: .supportsRecap) ?? false
        supportsSkills = try c.decode(Bool.self, forKey: .supportsSkills)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(autoBypassesPermissions, forKey: .autoBypassesPermissions)
        try c.encode(canLeadTeam, forKey: .canLeadTeam)
        try c.encode(modelSwitchable, forKey: .modelSwitchable)
        try c.encode(phoneApprovals, forKey: .phoneApprovals)
        try c.encode(publishesArtifacts, forKey: .publishesArtifacts)
        try c.encode(reportsCostUsd, forKey: .reportsCostUsd)
        try c.encode(supportsAdvisor, forKey: .supportsAdvisor)
        try c.encode(supportsAutoMode, forKey: .supportsAutoMode)
        try c.encode(supportsClear, forKey: .supportsClear)
        try c.encode(supportsCompact, forKey: .supportsCompact)
        try c.encode(supportsEffort, forKey: .supportsEffort)
        try c.encode(supportsImages, forKey: .supportsImages)
        try c.encode(supportsLanternTools, forKey: .supportsLanternTools)
        try c.encode(supportsRecap, forKey: .supportsRecap)
        try c.encode(supportsSkills, forKey: .supportsSkills)
    }
}
