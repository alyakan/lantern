import Foundation
import LanternLink
import LanternProtocol
import LanternView
import Observation

private func readJSON(_ store: any SecretStore, _ key: String) -> Any? {
    guard let raw = try? store.get(key), let data = raw.data(using: .utf8) else { return nil }
    return try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
}

private func writeJSON(_ store: any SecretStore, _ key: String, _ value: Any) {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed]) else { return }
    // Not remembered: it holds until the app closes.
    try? store.set(String(decoding: data, as: UTF8.self), for: key)
}

/// Which chats have something new in them: where each chat stood (the Mac's `active_at`) when this phone last showed it. A chat
/// that has moved on since, and is waiting for you, is unread. Kept on this phone only, where the React Native app kept it.
@Observable
public final class SeenMarks {
    static let key = "lantern.chats-seen"
    /// How many chats' marks are kept: the stored value stays small.
    public static let kept = 60

    /// What is known of where each chat was last shown; nil until it is (so nothing is called unread before that).
    public private(set) var marks: [String: Int]?

    @ObservationIgnored private var all: [String: Int] = [:]
    @ObservationIgnored private var loaded = false
    /// The first launch (nothing kept yet): what is there now counts as seen, so the whole list doesn't start out unread.
    @ObservationIgnored private var first = false
    @ObservationIgnored private var saving: Task<Void, Never>?
    @ObservationIgnored private let store: any SecretStore

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    public func load() async {
        guard !loaded else { return }
        let kept = (readJSON(store, Self.key) as? [String: Any])?.compactMapValues { v -> Int? in
            guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
            return n.intValue
        }
        // A mark made while this was reading (the chat was opened first) stays.
        all = (kept ?? [:]).merging(all) { _, made in made }
        first = kept == nil && all.isEmpty
        loaded = true
        publish()
    }

    private func publish() {
        let next = loaded && !first ? all : nil
        if next != marks { marks = next }
    }

    /// The chat is on screen, at `at` (its `active_at`): nothing in it is new any more.
    public func markSeen(_ slot: String, at: Int) {
        guard (all[slot] ?? -1) < at else { return }
        all[slot] = at
        changed()
    }

    /// Marks a chat unread again, as a mail app does: its mark goes back to before everything in it.
    public func markUnread(_ slot: String) {
        all[slot] = 0
        changed()
    }

    /// The chats the Mac lists now: the first time ever they count as seen, and a chat no longer listed has its mark dropped.
    public func settle(_ chats: [(slot: String, activeAt: Int)]) {
        guard !chats.isEmpty, loaded else { return }
        var moved = false
        if first {
            for c in chats { all[c.slot] = c.activeAt }
            first = false
            moved = true
        }
        let listed = Set(chats.map(\.slot))
        for slot in all.keys where !listed.contains(slot) {
            all[slot] = nil
            moved = true
        }
        if moved { changed() }
    }

    private func changed() {
        publish()
        // A burst of marks (a chat streaming while it is open) is written down once.
        guard saving == nil else { return }
        saving = Task {
            try? await Task.sleep(for: .seconds(1))
            self.save()
        }
    }

    /// Writes the newest marks down now.
    public func save() {
        saving?.cancel()
        saving = nil
        let newest = all.sorted { $0.value > $1.value }.prefix(Self.kept)
        writeJSON(store, Self.key, Dictionary(uniqueKeysWithValues: newest.map { ($0.key, $0.value) }))
    }

    /// Forgets everything (the phone was unpaired).
    public func forget() {
        all = [:]
        first = true
        try? store.delete(Self.key)
        publish()
    }
}

/// The chats pinned to the top of Home, on this phone only, where the React Native app kept them. A chat the Mac no longer lists
/// is unpinned, so the list stays as short as the chats.
@Observable
public final class Pins {
    static let key = "lantern.pinned-chats"
    /// How many chats can be pinned.
    public static let kept = 12

    /// The pinned chats' slots, newest pin first.
    public private(set) var slots: [String] = []
    @ObservationIgnored private var loaded = false
    @ObservationIgnored private let store: any SecretStore

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    public func load() async {
        guard !loaded else { return }
        let kept = ((readJSON(store, Self.key) as? [Any]) ?? []).compactMap { $0 as? String }
        // A pin made while this was reading stays.
        slots = Array((slots + kept.filter { !slots.contains($0) }).prefix(Self.kept))
        loaded = true
    }

    /// Pins a chat at the top of the pins (the oldest pin past the limit drops off), or unpins it.
    public func set(_ slot: String, pinned: Bool) {
        guard pinned != slots.contains(slot) else { return }
        slots = pinned ? Array(([slot] + slots).prefix(Self.kept)) : slots.filter { $0 != slot }
        writeJSON(store, Self.key, slots)
    }

    /// The chats the Mac lists now: a pin on one that is gone is dropped.
    public func settle(_ listed: [String]) {
        guard !listed.isEmpty, loaded else { return }
        let keep = slots.filter { listed.contains($0) }
        guard keep.count != slots.count else { return }
        slots = keep
        writeJSON(store, Self.key, slots)
    }

    public func forget() {
        slots = []
        try? store.delete(Self.key)
    }
}

/// The chats whose highlights page has been opened on this phone: highlights stay on for each. The Mac is told
/// (`Sync.highlighted`), so that Claude writes their cards.
public final class HighlightChats {
    static let key = "lantern.highlight-chats"
    /// How many chats are remembered (the newest): the stored value stays small.
    public static let kept = 60

    private var slots: [String] {
        didSet { if slots != oldValue { changed?() } }
    }
    private let store: any SecretStore
    /// Called when a chat is added or forgotten.
    var changed: (() -> Void)?

    public var all: Set<String> { Set(slots) }

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
        slots = Array(((readJSON(store, Self.key) as? [Any]) ?? []).compactMap { $0 as? String }.suffix(Self.kept))
    }

    public func has(_ slot: String) -> Bool { slots.contains(slot) }

    /// The chat's highlights page is being shown: call it as often as that happens.
    public func open(_ slot: String) {
        guard !has(slot) else { return }
        slots = Array((slots + [slot]).suffix(Self.kept))
        writeJSON(store, Self.key, slots)
    }

    /// The chats the Mac lists now: one that is gone is forgotten.
    public func settle(_ listed: [String]) {
        guard !listed.isEmpty else { return }
        let keep = slots.filter { listed.contains($0) }
        guard keep.count != slots.count else { return }
        slots = keep
        writeJSON(store, Self.key, slots)
    }

    public func forget() {
        slots = []
        try? store.delete(Self.key)
    }
}

/// How Home lists the chats, chosen in Home's settings menu (no control on the page itself): the most recent first, or under
/// their projects. Kept where the React Native app kept it.
@Observable
public final class HomePrefs {
    static let groupingKey = "lantern.home-grouping"
    static let foldedKey = "lantern.home-folded"
    /// How many folded projects are remembered (the newest folded): the stored value stays small.
    public static let foldedKept = 40
    @ObservationIgnored private let store: any SecretStore

    public var grouping: Grouping {
        didSet { try? store.set(grouping.rawValue, for: Self.groupingKey) }
    }

    /// The projects whose chats are folded away under their name, by name, oldest folded first.
    public private(set) var folded: [String]

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
        grouping = (try? store.get(Self.groupingKey)) == "project" ? .project : .recent
        folded = Array((((readJSON(store, Self.foldedKey) as? [Any]) ?? []).compactMap { $0 as? String }).suffix(Self.foldedKept))
    }

    public func isFolded(_ project: String) -> Bool { folded.contains(project) }

    /// Folds a project's chats away under its name, or opens them again; remembered on this phone.
    public func toggleFolded(_ project: String) {
        folded = isFolded(project) ? folded.filter { $0 != project } : Array((folded + [project]).suffix(Self.foldedKept))
        writeJSON(store, Self.foldedKey, folded)
    }
}

/// What New chat remembers between chats: the project this phone last started one in, and Ask or Auto. Kept where the React
/// Native app kept them.
@Observable
public final class NewChatPrefs {
    static let lastProjectKey = "lantern.last-project"
    static let permissionsKey = "lantern.new-chat-permissions"
    @ObservationIgnored private let store: any SecretStore

    public var lastProject: String? {
        didSet { if let lastProject { try? store.set(lastProject, for: Self.lastProjectKey) } }
    }

    public var permissions: RemotePermissions {
        didSet { try? store.set(permissions.rawValue, for: Self.permissionsKey) }
    }

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
        lastProject = try? store.get(Self.lastProjectKey)
        permissions = (try? store.get(Self.permissionsKey)) == "auto" ? .auto : .ask
    }
}
