// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The counts of a test run a thread reported.
public struct RemoteThreadTests: Codable, Sendable, Hashable {
    public var failed: Int
    public var framework: String
    public var passed: Int

    public init(failed: Int, framework: String, passed: Int) {
        self.failed = failed
        self.framework = framework
        self.passed = passed
    }

    enum CodingKeys: String, CodingKey {
        case failed
        case framework
        case passed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        failed = try c.decode(Int.self, forKey: .failed)
        framework = try c.decode(String.self, forKey: .framework)
        passed = try c.decode(Int.self, forKey: .passed)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(failed, forKey: .failed)
        try c.encode(framework, forKey: .framework)
        try c.encode(passed, forKey: .passed)
    }
}
