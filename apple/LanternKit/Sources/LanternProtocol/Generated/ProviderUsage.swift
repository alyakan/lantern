// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct ProviderUsage: Codable, Sendable, Hashable {
    public var provider: String
    public var updatedAt: Int
    public var windows: [UsageWindow]

    public init(provider: String, updatedAt: Int, windows: [UsageWindow]) {
        self.provider = provider
        self.updatedAt = updatedAt
        self.windows = windows
    }

    enum CodingKeys: String, CodingKey {
        case provider
        case updatedAt = "updated_at"
        case windows
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        provider = try c.decode(String.self, forKey: .provider)
        updatedAt = try c.decode(Int.self, forKey: .updatedAt)
        windows = try c.decode([UsageWindow].self, forKey: .windows)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(provider, forKey: .provider)
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encode(windows, forKey: .windows)
    }
}
