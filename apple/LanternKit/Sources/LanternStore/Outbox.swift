import Foundation
import LanternLink
import LanternProtocol

/// A message the user sent that the Mac hasn't said it took: kept on this phone until it went (or the Mac refused it), so one
/// written while the Mac couldn't be reached, or lost with the link, or still going when the app closed, goes once the Mac is
/// back. `epoch`: the Mac's run it was written for (its chats are named afresh each run, so a slot is only that run's).
public struct Held: Equatable, Sendable, Codable {
    public var slot: String
    public var text: String
    public var clientId: String
    public var epoch: Int?
    public var at: Int
    /// The chat's project when it was written (nil: none). An empty chat's slot can take another project's chat.
    public var project: String?
    /// Whether the chat was in the list when it was written: when not (or in what an older build kept), the project isn't checked.
    public var projectKnown: Bool
    /// The chat's conversation (RemoteChat's `session`) when it was written: after Lantern restarted, the chat it is for is the one
    /// with this conversation, whatever its slot is now (nil: not known, so it can only go to the run it was written for).
    public var session: String?
    /// How many photos went with it: they are kept while the app runs only (they are big), so one whose photos weren't kept doesn't go
    /// without them.
    public var images: Int
    /// It was asked of the Mac: a Mac that doesn't keep a line (and so can't tell a message sent twice) isn't sent it again.
    public var tried: Bool

    public init(slot: String, text: String, clientId: String, epoch: Int?, at: Int, project: String?, projectKnown: Bool = true, session: String? = nil, images: Int = 0, tried: Bool = false) {
        self.slot = slot
        self.text = text
        self.clientId = clientId
        self.epoch = epoch
        self.at = at
        self.project = project
        self.projectKnown = projectKnown
        self.session = session
        self.images = images
        self.tried = tried
    }

    enum CodingKeys: String, CodingKey {
        case slot, text, clientId, epoch, at, project, session, images, tried
    }

    // As the React Native app kept it: `project` absent means unknown, null means none.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slot = try c.decode(String.self, forKey: .slot)
        text = try c.decode(String.self, forKey: .text)
        clientId = try c.decode(String.self, forKey: .clientId)
        epoch = try c.decodeIfPresent(Int.self, forKey: .epoch)
        at = try c.decode(Int.self, forKey: .at)
        projectKnown = c.contains(.project)
        project = try c.decodeIfPresent(String.self, forKey: .project)
        session = try c.decodeIfPresent(String.self, forKey: .session)
        images = try c.decodeIfPresent(Int.self, forKey: .images) ?? 0
        tried = try c.decodeIfPresent(Bool.self, forKey: .tried) ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(slot, forKey: .slot)
        try c.encode(text, forKey: .text)
        try c.encode(clientId, forKey: .clientId)
        try c.encode(epoch, forKey: .epoch)
        try c.encode(at, forKey: .at)
        if projectKnown { try c.encode(project, forKey: .project) }
        try c.encodeIfPresent(session, forKey: .session)
        if images > 0 { try c.encode(images, forKey: .images) }
        if tried { try c.encode(tried, forKey: .tried) }
    }
}

/// What waits, the Mac run this phone last spoke to (what a message written before any connection this launch is for), and the
/// messages that waited and couldn't go (their chat couldn't be found again), until the user sends each to a chat or lets it go.
public struct Kept: Equatable, Sendable, Codable {
    public var held: [Held]
    public var epoch: Int?
    public var notSent: [Held]
    public init(held: [Held] = [], epoch: Int? = nil, notSent: [Held] = []) {
        self.held = held
        self.epoch = epoch
        self.notSent = notSent
    }
}

public protocol OutboxStore: AnyObject {
    func load() async -> Kept
    func save(_ kept: Kept) async
}

/// Keeps nothing past the app's run.
public final class NoOutbox: OutboxStore {
    public init() {}
    public func load() async -> Kept { Kept() }
    public func save(_: Kept) async {}
}

/// The outbox in the Keychain, where the React Native app kept it ("lantern.outbox"), so what waited goes after the update.
public final class KeychainOutbox: OutboxStore {
    /// How many wait at most, and how much of each is kept: all the Mac takes, since a message cut short would go cut short.
    public static let kept = 50
    static let textMax = 100_000
    static let key = "lantern.outbox"
    private let store: any SecretStore

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    public func load() async -> Kept {
        guard let raw = try? store.get(Self.key), let data = raw.data(using: .utf8),
              let object = try? JSONDecoder().decode(JSONValue.self, from: data), case let .object(fields) = object
        else { return Kept() }
        func list(_ key: String) -> [Held] {
            guard case let .array(list) = fields[key] else { return [] }
            return list.compactMap { try? JSONDecoder().decode(Held.self, from: JSONEncoder().encode($0)) }.suffix(Self.kept)
        }
        var epoch: Int?
        if case let .number(n) = fields["epoch"] { epoch = Int(n) }
        return Kept(held: list("held"), epoch: epoch, notSent: list("notSent"))
    }

    public func save(_ kept: Kept) async {
        let trim = { (list: [Held]) in
            Array(list.suffix(Self.kept).map { h in
                var h = h
                h.text = String(h.text.prefix(Self.textMax))
                return h
            })
        }
        guard let data = try? JSONEncoder().encode(Kept(held: trim(kept.held), epoch: kept.epoch, notSent: trim(kept.notSent))) else { return }
        // Not kept on the phone: it holds until the app closes.
        try? store.set(String(decoding: data, as: UTF8.self), for: Self.key)
    }

    /// Forgets what waits, and the Mac run (the phone was unpaired: it was for another Mac).
    public func forget() {
        try? store.delete(Self.key)
    }
}

