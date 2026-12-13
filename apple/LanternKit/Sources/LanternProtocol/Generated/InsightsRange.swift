// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The stretch of time asked about. Savings compare it with the stretch of the same length before it.
public enum InsightsRange: Codable, Sendable, Hashable {
    case today
    case week
    case month
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [InsightsRange] = [.today, .week, .month]

    public init(rawValue: String) {
        switch rawValue {
        case "today": self = .today
        case "week": self = .week
        case "month": self = .month
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .today: "today"
        case .week: "week"
        case .month: "month"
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
