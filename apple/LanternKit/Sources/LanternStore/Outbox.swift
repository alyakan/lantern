import Foundation
import LanternLink
import LanternProtocol

/// A message written while the Mac couldn't be reached, kept on this phone until it goes. `epoch`: the Mac's run it was written
/// for (its chats are named afresh each run, so a slot is only that run's).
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

    public init(slot: String, text: String, clientId: String, epoch: Int?, at: Int, project: String?, projectKnown: Bool = true) {
        self.slot = slot
        self.text = text
        self.clientId = clientId
        self.epoch = epoch
        self.at = at
        self.project = project
        self.projectKnown = projectKnown
    }

    enum CodingKeys: String, CodingKey {
        case slot, text, clientId, epoch, at, project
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
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(slot, forKey: .slot)
        try c.encode(text, forKey: .text)
        try c.encode(clientId, forKey: .clientId)
        try c.encode(epoch, forKey: .epoch)
        try c.encode(at, forKey: .at)
        if projectKnown { try c.encode(project, forKey: .project) }
    }
}

/// What waits, and the Mac run this phone last spoke to (what a message written before any connection this launch is for).
public struct Kept: Equatable, Sendable, Codable {
    public var held: [Held]
    public var epoch: Int?
    public init(held: [Held] = [], epoch: Int? = nil) {
        self.held = held
        self.epoch = epoch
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
    /// How many wait at most, and how much of each is kept (as a draft is).
    public static let kept = 20
    static let textMax = 4000
    static let key = "lantern.outbox"
    private let store: any SecretStore

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    public func load() async -> Kept {
        guard let raw = try? store.get(Self.key), let data = raw.data(using: .utf8),
              let object = try? JSONDecoder().decode(JSONValue.self, from: data), case let .object(fields) = object
        else { return Kept() }
        var held: [Held] = []
        if case let .array(list) = fields["held"] {
            for item in list {
                if let h = try? JSONDecoder().decode(Held.self, from: JSONEncoder().encode(item)) { held.append(h) }
            }
        }
        var epoch: Int?
        if case let .number(n) = fields["epoch"] { epoch = Int(n) }
        return Kept(held: Array(held.suffix(Self.kept)), epoch: epoch)
    }

    public func save(_ kept: Kept) async {
        let held = kept.held.suffix(Self.kept).map { h in
            var h = h
            h.text = String(h.text.prefix(Self.textMax))
            return h
        }
        guard let data = try? JSONEncoder().encode(Kept(held: Array(held), epoch: kept.epoch)) else { return }
        // Not kept on the phone: it holds until the app closes.
        try? store.set(String(decoding: data, as: UTF8.self), for: Self.key)
    }

    /// Forgets what waits, and the Mac run (the phone was unpaired: it was for another Mac).
    public func forget() {
        try? store.delete(Self.key)
    }
}

