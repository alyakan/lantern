// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// How a chat goes about its work: a plain conversation, one page at a time in a flavour (Build, Review, Debug or Design), or a
/// Lead running a team of agents. A phone can put a chat on Chat or Step by step; a team is started on the Mac.
public enum RemoteWorkflow: Codable, Sendable, Hashable {
    case chat
    case steps
    case team
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [RemoteWorkflow] = [.chat, .steps, .team]

    public init(rawValue: String) {
        switch rawValue {
        case "chat": self = .chat
        case "steps": self = .steps
        case "team": self = .team
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .chat: "chat"
        case .steps: "steps"
        case .team: "team"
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
