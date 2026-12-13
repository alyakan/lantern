// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Which changes the phone's Changes pane shows, as the Mac's Changes tab names them: "This chat", "Uncommitted", "This branch".
public enum RemoteChangeScope: Codable, Sendable, Hashable {
    case chat
    case uncommitted
    case branch
    /// A value this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    /// Every value this phone knows.
    public static let known: [RemoteChangeScope] = [.chat, .uncommitted, .branch]

    public init(rawValue: String) {
        switch rawValue {
        case "chat": self = .chat
        case "uncommitted": self = .uncommitted
        case "branch": self = .branch
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .chat: "chat"
        case .uncommitted: "uncommitted"
        case .branch: "branch"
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
