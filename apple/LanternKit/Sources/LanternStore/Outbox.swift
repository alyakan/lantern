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
    /// In Not sent: why it didn't go (the Mac refused it, its photos weren't kept…). Nil: its chat couldn't be found, and it goes by
    /// itself should the Mac list that chat after all.
    public var why: String?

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
        case slot, text, clientId, epoch, at, project, session, images, tried, why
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
        why = try c.decodeIfPresent(String.self, forKey: .why)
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
        try c.encodeIfPresent(why, forKey: .why)
    }
}

/// A new chat asked for from this phone that the Mac hasn't made yet: its first message, what was sent from its page after it,
/// and what it was asked on. Kept like a message, so the app closing doesn't lose what was typed.
public struct HeldStart: Equatable, Sendable, Codable {
    public var id: String
    public var project: String
    public var projectName: String
    public var text: String
    public var queued: [String]
    public var clientId: String
    public var at: Int
    public var choice: NewChatChoice
    /// How many photos went with it (kept while the app runs only).
    public var images: Int
    /// It was asked of the Mac, in this run of the Mac's (nil: not yet): asked again of another run, the Mac might make a second chat.
    public var askedOf: Int?
    public var asked: Bool

    public init(id: String, project: String, projectName: String, text: String, queued: [String] = [], clientId: String, at: Int,
                choice: NewChatChoice = .init(), images: Int = 0, asked: Bool = false, askedOf: Int? = nil) {
        self.id = id
        self.project = project
        self.projectName = projectName
        self.text = text
        self.queued = queued
        self.clientId = clientId
        self.at = at
        self.choice = choice
        self.images = images
        self.asked = asked
        self.askedOf = askedOf
    }
}

/// What waits, the Mac run this phone last spoke to (what a message written before any connection this launch is for), the
/// messages that didn't go (Not sent) until the user sends each to a chat or lets it go, and the new chats not made yet.
public struct Kept: Equatable, Sendable, Codable {
    public var held: [Held]
    public var epoch: Int?
    public var notSent: [Held]
    public var starts: [HeldStart]
    public init(held: [Held] = [], epoch: Int? = nil, notSent: [Held] = [], starts: [HeldStart] = []) {
        self.held = held
        self.epoch = epoch
        self.notSent = notSent
        self.starts = starts
    }

    enum CodingKeys: String, CodingKey {
        case held, epoch, notSent, starts
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        held = try c.decodeIfPresent([Held].self, forKey: .held) ?? []
        epoch = try c.decodeIfPresent(Int.self, forKey: .epoch)
        notSent = try c.decodeIfPresent([Held].self, forKey: .notSent) ?? []
        starts = try c.decodeIfPresent([HeldStart].self, forKey: .starts) ?? []
    }

    public var isEmpty: Bool { held.isEmpty && notSent.isEmpty && starts.isEmpty }

    /// What can be read of a copy that doesn't read whole: each message that reads, the rest left out.
    static func salvage(_ data: Data) -> Kept {
        guard let object = try? JSONDecoder().decode(JSONValue.self, from: data), case let .object(fields) = object else { return Kept() }
        func list<T: Decodable>(_ key: String, _: T.Type) -> [T] {
            guard case let .array(list) = fields[key] else { return [] }
            return list.compactMap { try? JSONDecoder().decode(T.self, from: JSONEncoder().encode($0)) }
        }
        var epoch: Int?
        if case let .number(n) = fields["epoch"] { epoch = Int(n) }
        return Kept(held: list("held", Held.self), epoch: epoch, notSent: list("notSent", Held.self), starts: list("starts", HeldStart.self))
    }
}

/// What was kept can't be read now: the phone hasn't been unlocked since it started. It is read again later; nothing is written over
/// it meanwhile.
public struct OutboxLocked: Error {
    public init() {}
}

public protocol OutboxStore: AnyObject {
    /// What was kept. Throws when it is there but can't be read now (the phone hasn't been unlocked since it started): then nothing
    /// may be written over it until it has been read.
    func load() async throws -> Kept
    /// Some of what was kept couldn't be read back (the last load left it out).
    var partlyRead: Bool { get }
    /// Writes it all, or says it couldn't (the last copy then stays as it was).
    func save(_ kept: Kept) async -> Bool
    /// Forgets it all (the phone was unpaired: it was for another Mac).
    func forget()
}

public extension OutboxStore {
    var partlyRead: Bool { false }
}

/// Keeps nothing past the app's run.
public final class NoOutbox: OutboxStore {
    public init() {}
    public func load() async -> Kept { Kept() }
    public func save(_: Kept) async -> Bool { true }
    public func forget() {}
}

/// The outbox as a file in the app's own container, readable once the phone was first unlocked after starting (a notification's
/// Reply is kept while the phone is locked): whole, and as big as it needs to be, unlike a Keychain item. What an older build kept
/// in the Keychain is read the first time, and let go of once it is in the file.
public final class FileOutbox: OutboxStore {
    /// Where the app keeps it.
    public static var appURL: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("Outbox", isDirectory: true).appendingPathComponent("lantern-outbox.json")
    }

    private let url: URL
    private var legacy: KeychainOutbox?
    public private(set) var partlyRead = false
    /// False while a copy that couldn't be read couldn't be set aside either: it is never written over (each write tries again).
    private var writable = true
    /// The Keychain's copy was read in this run (or there was none): only then is it let go of by a write. One that couldn't be read,
    /// or wasn't read because the file was there, is let go of on Unpair only.
    private var legacyRead = false

    private let locked: @MainActor @Sendable () -> Bool

    /// `locked`: whether the phone hasn't been unlocked since it started (its files can't be read then).
    public init(url: URL, legacy: KeychainOutbox? = nil, locked: @escaping @MainActor @Sendable () -> Bool = { false }) {
        self.url = url
        self.legacy = legacy
        self.locked = locked
    }

    /// Throws OutboxLocked only when the phone hasn't been unlocked since it started. Any other read that fails is set aside (or,
    /// when it can't be, never written over), said (`partlyRead`), and the app goes on without it.
    public func load() async throws -> Kept {
        partlyRead = false
        // None yet: what an older build kept in the Keychain, if anything.
        guard FileManager.default.fileExists(atPath: url.path) else {
            do {
                let kept = try await legacy?.load() ?? Kept()
                legacyRead = true
                return kept
            } catch {
                if await locked() { throw OutboxLocked() }
                // Not for want of an unlock: left in the Keychain (forget() still lets go of it), and the app goes on.
                partlyRead = true
                return Kept()
            }
        }
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            if await locked() { throw OutboxLocked() }
            partlyRead = true
            setAside()
            return Kept()
        }
        if let kept = try? JSONDecoder().decode(Kept.self, from: data) { return kept }
        // Read, but not all of it makes sense: what does is kept, and the copy is set aside for what doesn't.
        partlyRead = true
        setAside()
        return Kept.salvage(data)
    }

    /// Moves a copy that couldn't be read out of the way, under a name of its own; when it can't be moved, it is never written over.
    private func setAside() {
        // Gone meanwhile: nothing is in the way.
        guard FileManager.default.fileExists(atPath: url.path) else {
            writable = true
            return
        }
        let name = "unreadable-\(Int(Date().timeIntervalSince1970))-\(UUID().uuidString.prefix(8))"
        do {
            try FileManager.default.moveItem(at: url, to: url.appendingPathExtension(name))
            writable = true
        } catch {
            writable = false
        }
    }

    public func save(_ kept: Kept) async -> Bool {
        // The copy that couldn't be read is still in the way: moved now, if it can be.
        if !writable { setAside() }
        guard writable else { return false }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(kept)
            #if os(iOS)
                try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
                try data.write(to: url, options: [.atomic])
            #endif
            // Messages for one Mac, on this phone only: not in backups, or another phone restored from one.
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var file = url
            try? file.setResourceValues(values)
            var folder = url.deletingLastPathComponent()
            try? folder.setResourceValues(values)
        } catch {
            return false
        }
        // In the file now: the Keychain's copy is an older build's (one that couldn't be read is left for Unpair).
        if let legacy, legacyRead {
            legacy.forget()
            self.legacy = nil
        }
        return true
    }

    public func forget() {
        try? FileManager.default.removeItem(at: url)
        // And any copy put aside as unreadable.
        let folder = url.deletingLastPathComponent()
        let aside = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in aside where name.hasPrefix(url.lastPathComponent + ".unreadable-") {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
        legacy?.forget()
        writable = true
    }
}

/// The outbox in the Keychain, where the React Native app and earlier builds kept it ("lantern.outbox"): read once, then let go of
/// for the file (see FileOutbox).
public final class KeychainOutbox: OutboxStore {
    static let key = "lantern.outbox"
    private let store: any SecretStore

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    /// Throws when the Keychain can't be read now (locked): it isn't let go of then.
    public func load() async throws -> Kept {
        guard let raw = try store.get(Self.key), let data = raw.data(using: .utf8) else { return Kept() }
        return Kept.salvage(data)
    }

    public func save(_ kept: Kept) async -> Bool {
        guard let data = try? JSONEncoder().encode(kept) else { return false }
        do {
            try store.set(String(decoding: data, as: UTF8.self), for: Self.key)
            return true
        } catch {
            return false
        }
    }

    public func forget() {
        try? store.delete(Self.key)
    }
}
