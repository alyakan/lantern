// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a project's new chats run on when a phone chooses nothing, named as a phone shows it in place of "the project's own".
public struct RemoteProjectRun: Codable, Sendable, Hashable {
    /// The effort it runs at ("high"), when one is set. None: the provider's own.
    public var effort: String?
    /// The project's folder; None for every project without a choice of its own.
    public var folder: String?
    /// What it runs on, in a word or two: the preset's name, else the model's ("Opus 5.5"). None when the Mac doesn't know yet.
    public var model: String?
    /// Where it runs: a provider's id as Controls' `providers` name it, or "claude" for Claude Code.
    public var provider: String

    public init(effort: String? = nil, folder: String? = nil, model: String? = nil, provider: String) {
        self.effort = effort
        self.folder = folder
        self.model = model
        self.provider = provider
    }

    enum CodingKeys: String, CodingKey {
        case effort
        case folder
        case model
        case provider
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        effort = try c.decodeIfPresent(String.self, forKey: .effort)
        folder = try c.decodeIfPresent(String.self, forKey: .folder)
        model = try c.decodeIfPresent(String.self, forKey: .model)
        provider = try c.decode(String.self, forKey: .provider)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(effort, forKey: .effort)
        try c.encodeIfPresent(folder, forKey: .folder)
        try c.encodeIfPresent(model, forKey: .model)
        try c.encode(provider, forKey: .provider)
    }
}
