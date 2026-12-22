// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemoteShipRunStep: Codable, Sendable, Hashable {
    public var error: String?
    public var label: String
    public var secs: Int
    /// "waiting", "running", "done", "failed" or "skipped".
    public var state: String

    public init(error: String? = nil, label: String, secs: Int, state: String) {
        self.error = error
        self.label = label
        self.secs = secs
        self.state = state
    }

    enum CodingKeys: String, CodingKey {
        case error
        case label
        case secs
        case state
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        label = try c.decode(String.self, forKey: .label)
        secs = try c.decode(Int.self, forKey: .secs)
        state = try c.decode(String.self, forKey: .state)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(error, forKey: .error)
        try c.encode(label, forKey: .label)
        try c.encode(secs, forKey: .secs)
        try c.encode(state, forKey: .state)
    }
}
