// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a phone may choose for a chat (the answer to Request::Controls).
public struct Controls: Codable, Sendable, Hashable {
    /// The Claude accounts a chat may run on besides the default login (only from a Mac whose Welcome lists "accounts"). Empty or
    /// left out: there is only the default login, and a phone shows no choice.
    public var accounts: [RemoteAccount]?
    /// The Mac lets phones use Auto (Settings › Remote control). Off: Ask is the only choice, and the Mac refuses Auto.
    public var allowAuto: Bool
    /// Each provider's models, for a chat a phone starts (only from a Mac whose Welcome lists "newchatmodel"). A Mac that doesn't say
    /// leaves it out: the phone then offers no model.
    public var models: [RemoteModels]?
    public var presets: [RemotePreset]
    /// Where a chat may run, when the Mac has more than Claude Code to offer (empty: only Claude Code, as before). A Mac that
    /// doesn't say leaves it out, which reads as empty.
    public var providers: [RemoteProvider]?
    /// What each project's new chats run on when a phone chooses nothing (the one with no folder: every other project), so a
    /// phone names it instead of saying "the project's own". A Mac that doesn't say leaves it out.
    public var runs: [RemoteProjectRun]?

    public init(accounts: [RemoteAccount]? = nil, allowAuto: Bool, models: [RemoteModels]? = nil, presets: [RemotePreset], providers: [RemoteProvider]? = nil, runs: [RemoteProjectRun]? = nil) {
        self.accounts = accounts
        self.allowAuto = allowAuto
        self.models = models
        self.presets = presets
        self.providers = providers
        self.runs = runs
    }

    enum CodingKeys: String, CodingKey {
        case accounts
        case allowAuto = "allow_auto"
        case models
        case presets
        case providers
        case runs
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        accounts = try c.decodeIfPresent([RemoteAccount].self, forKey: .accounts)
        allowAuto = try c.decode(Bool.self, forKey: .allowAuto)
        models = try c.decodeIfPresent([RemoteModels].self, forKey: .models)
        presets = try c.decode([RemotePreset].self, forKey: .presets)
        providers = try c.decodeIfPresent([RemoteProvider].self, forKey: .providers)
        runs = try c.decodeIfPresent([RemoteProjectRun].self, forKey: .runs)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(accounts, forKey: .accounts)
        try c.encode(allowAuto, forKey: .allowAuto)
        try c.encodeIfPresent(models, forKey: .models)
        try c.encode(presets, forKey: .presets)
        try c.encodeIfPresent(providers, forKey: .providers)
        try c.encodeIfPresent(runs, forKey: .runs)
    }
}
