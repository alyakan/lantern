// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The Desk as the Mac's window has it (see remote/desk.rs): its Desks, and a card for each answer that finished in their chats.
/// What each chat is doing now is the chat list's (`RemoteChat`), and what waits on the user is ListWaiting's.
public struct RemoteDesk: Codable, Sendable, Hashable {
    /// Oldest first, the newest only.
    public var cards: [RemoteDeskCard]
    /// The first is home: it has every project no other Desk has.
    public var desks: [RemoteDeskInfo]

    public init(cards: [RemoteDeskCard], desks: [RemoteDeskInfo]) {
        self.cards = cards
        self.desks = desks
    }

    enum CodingKeys: String, CodingKey {
        case cards
        case desks
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cards = try c.decode([RemoteDeskCard].self, forKey: .cards)
        desks = try c.decode([RemoteDeskInfo].self, forKey: .desks)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(cards, forKey: .cards)
        try c.encode(desks, forKey: .desks)
    }
}
