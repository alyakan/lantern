// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One provider's models: `provider` is its id as Controls' `providers` name it, or "claude" for Claude Code.
public struct RemoteModels: Codable, Sendable, Hashable {
    public var models: [RemoteModel]
    public var provider: String

    public init(models: [RemoteModel], provider: String) {
        self.models = models
        self.provider = provider
    }

    enum CodingKeys: String, CodingKey {
        case models
        case provider
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        models = try c.decode([RemoteModel].self, forKey: .models)
        provider = try c.decode(String.self, forKey: .provider)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(models, forKey: .models)
        try c.encode(provider, forKey: .provider)
    }
}
