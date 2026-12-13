// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Shared wire contract consumed by both clients. The provider's adapter supplies the operations;
/// the clients do not classify providers by their names.
public struct ConversationConfiguration: Codable, Sendable, Hashable {
    public var capabilities: Capabilities
    public var effort: String?
    public var effortLevels: [String]
    public var model: String?
    public var models: [String]
    public var provider: String

    public init(capabilities: Capabilities, effort: String? = nil, effortLevels: [String], model: String? = nil, models: [String], provider: String) {
        self.capabilities = capabilities
        self.effort = effort
        self.effortLevels = effortLevels
        self.model = model
        self.models = models
        self.provider = provider
    }

    enum CodingKeys: String, CodingKey {
        case capabilities
        case effort
        case effortLevels = "effort_levels"
        case model
        case models
        case provider
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        capabilities = try c.decode(Capabilities.self, forKey: .capabilities)
        effort = try c.decodeIfPresent(String.self, forKey: .effort)
        effortLevels = try c.decode([String].self, forKey: .effortLevels)
        model = try c.decodeIfPresent(String.self, forKey: .model)
        models = try c.decode([String].self, forKey: .models)
        provider = try c.decode(String.self, forKey: .provider)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(capabilities, forKey: .capabilities)
        try c.encodeIfPresent(effort, forKey: .effort)
        try c.encode(effortLevels, forKey: .effortLevels)
        try c.encodeIfPresent(model, forKey: .model)
        try c.encode(models, forKey: .models)
        try c.encode(provider, forKey: .provider)
    }
}
