// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Ask or Auto: what a chat does about asking before it acts. A phone may ask for Auto only when the Mac's setting allows it.
public enum RemotePermissions: Codable, Sendable, Hashable {
    case ask
    case auto
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [RemotePermissions] = [.ask, .auto]

    public init(rawValue: String) {
        switch rawValue {
        case "ask": self = .ask
        case "auto": self = .auto
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .ask: "ask"
        case .auto: "auto"
        case let .unknown(value): value
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        try c.encode(rawValue)
    }
}
