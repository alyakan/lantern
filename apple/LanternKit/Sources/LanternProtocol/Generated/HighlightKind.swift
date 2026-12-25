// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public enum HighlightKind: Codable, Sendable, Hashable {
    case ask
    case todo
    case problem
    case point
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [HighlightKind] = [.ask, .todo, .problem, .point]

    public init(rawValue: String) {
        switch rawValue {
        case "ask": self = .ask
        case "todo": self = .todo
        case "problem": self = .problem
        case "point": self = .point
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .ask: "ask"
        case .todo: "todo"
        case .problem: "problem"
        case .point: "point"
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
