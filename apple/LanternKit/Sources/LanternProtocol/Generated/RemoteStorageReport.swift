// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// How the last clear a phone started went.
public struct RemoteStorageReport: Codable, Sendable, Hashable {
    /// When it finished, in milliseconds since 1970.
    public var at: Int
    public var failed: Int
    public var freed: Int
    public var ok: Int

    public init(at: Int, failed: Int, freed: Int, ok: Int) {
        self.at = at
        self.failed = failed
        self.freed = freed
        self.ok = ok
    }

    enum CodingKeys: String, CodingKey {
        case at
        case failed
        case freed
        case ok
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = try c.decode(Int.self, forKey: .at)
        failed = try c.decode(Int.self, forKey: .failed)
        freed = try c.decode(Int.self, forKey: .freed)
        ok = try c.decode(Int.self, forKey: .ok)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(at, forKey: .at)
        try c.encode(failed, forKey: .failed)
        try c.encode(freed, forKey: .freed)
        try c.encode(ok, forKey: .ok)
    }
}
