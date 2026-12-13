// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Where a chat stands, as the phone lists it (the hub's ChatStatus).
public enum ChatStatus: Codable, Sendable, Hashable {
    case needsYou
    case working
    case idle
    case asleep
    case ended
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [ChatStatus] = [.needsYou, .working, .idle, .asleep, .ended]

    public init(rawValue: String) {
        switch rawValue {
        case "needs_you": self = .needsYou
        case "working": self = .working
        case "idle": self = .idle
        case "asleep": self = .asleep
        case "ended": self = .ended
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .needsYou: "needs_you"
        case .working: "working"
        case .idle: "idle"
        case .asleep: "asleep"
        case .ended: "ended"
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
