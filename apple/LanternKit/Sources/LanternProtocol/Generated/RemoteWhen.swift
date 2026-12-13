// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// When a change to a working chat's settings is made: `now` stops its turn first (and tells it to carry on), `finished` waits
/// for the turn to end by itself.
public enum RemoteWhen: Codable, Sendable, Hashable {
    case now
    case finished
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [RemoteWhen] = [.now, .finished]

    public init(rawValue: String) {
        switch rawValue {
        case "now": self = .now
        case "finished": self = .finished
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .now: "now"
        case .finished: "finished"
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
