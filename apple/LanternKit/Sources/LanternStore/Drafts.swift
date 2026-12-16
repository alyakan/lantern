import Foundation
import LanternLink
import LanternView

/// What was typed in a chat's message box and not sent, kept on this phone (the Keychain, where the React Native app kept it:
/// mobile/src/drafts.ts, same keys), so leaving the chat or the app closing loses nothing. The newest 12 chats only, and never
/// a terminal command (it may hold a secret). Photos attached and long pastes taken out of the box are held too, per chat, while
/// the app runs only: they are big, and the Keychain is no place for them.
@MainActor
public final class Drafts {
    static let indexKey = "lantern.drafts-index"
    static let prefix = "lantern.draft."
    public static let kept = 12
    public static let maxChars = 4000

    private let store: any SecretStore
    /// Held in memory too: a chat opened again is filled in at once, and a store that can't be written still keeps the draft
    /// until the app closes.
    private var memory: [String: String] = [:]
    private var pictures: [String: [PickedImage]] = [:]
    private var pasted: [String: [String]] = [:]

    public init(store: any SecretStore = ExpoKeychain.app) {
        self.store = store
    }

    /// A store key for a chat: the Keychain takes letters, digits, ".", "-" and "_".
    static func key(_ slot: String) -> String {
        let safe = String(slot.unicodeScalars.map { s -> Character in
            (s.isASCII && (CharacterSet.alphanumerics.contains(s) || "._-".unicodeScalars.contains(s))) ? Character(s) : "_"
        })
        return prefix + String(safe.prefix(80))
    }

    private func index() -> [String] {
        guard let raw = try? store.get(Self.indexKey), let data = raw.data(using: .utf8),
              let list = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return [] }
        return Array(list.compactMap { $0 as? String }.suffix(Self.kept))
    }

    private func writeIndex(_ list: [String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: list) else { return }
        try? store.set(String(decoding: data, as: UTF8.self), for: Self.indexKey)
    }

    /// The draft kept for a chat; "" when there is none.
    public func load(_ slot: String) -> String {
        if let held = memory[slot] { return held }
        return String(((try? store.get(Self.key(slot))) ?? nil)?.prefix(Self.maxChars) ?? "")
    }

    /// Keeps `text` as a chat's draft; an empty one (sent, or the box cleared) or a terminal command forgets it.
    public func save(_ slot: String, _ text: String) {
        let keep = isTerminal(text) || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : String(text.prefix(Self.maxChars))
        guard keep != (memory[slot] ?? load(slot)) else { return }
        var list = index().filter { $0 != slot }
        if keep.isEmpty {
            memory[slot] = nil
            try? store.delete(Self.key(slot))
            writeIndex(list)
            return
        }
        memory[slot] = keep
        list.append(slot)
        // The oldest beyond the limit are forgotten, so the Keychain doesn't fill with chats long closed.
        let over = max(0, list.count - Self.kept)
        for old in list.prefix(over) {
            memory[old] = nil
            try? store.delete(Self.key(old))
        }
        list.removeFirst(over)
        try? store.set(keep, for: Self.key(slot))
        writeIndex(list)
    }

    /// The photos attached in a chat and not sent yet.
    public func photos(_ slot: String) -> [PickedImage] { pictures[slot] ?? [] }

    public func setPhotos(_ slot: String, _ images: [PickedImage]) {
        pictures[slot] = images.isEmpty ? nil : Array(images.prefix(maxImages))
    }

    /// The long pastes taken out of a chat's box and held above it, not sent yet.
    public func held(_ slot: String) -> [String] { pasted[slot] ?? [] }

    public func setHeld(_ slot: String, _ list: [String]) {
        pasted[slot] = list.isEmpty ? nil : list
    }

    /// Forgets every draft (this phone was unpaired: its drafts are not another Mac's).
    public func forget() {
        for slot in Set(index() + memory.keys) { try? store.delete(Self.key(slot)) }
        try? store.delete(Self.indexKey)
        memory = [:]
        pictures = [:]
        pasted = [:]
    }
}
