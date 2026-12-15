import Foundation
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing

/// The last review's small things: a Reply kept while what was kept is still being read, the old Keychain copy let go on Unpair,
/// a copy that couldn't be set aside, and a chat that only went to sleep.
@MainActor
@Suite("What waits for the Mac: the last corners")
struct OutboxFollowupTests {
    private func sync(_ store: any OutboxStore) -> Sync {
        var n = 0
        return Sync(schedule: { $0() }, now: { 100 }, newId: { n += 1
            return "m-\(n)" }, outbox: store, settleWait: .zero, retryAfter: .seconds(600))
    }

    private func locked(_ reads: Int) -> MemoryOutbox {
        let store = MemoryOutbox([Held(slot: "a", text: "from before", clientId: "old-1", epoch: 7, at: 50, project: "web")], epoch: 7)
        store.lockedLoads = reads
        return store
    }

    private func mine(_ sync: Sync, _ slot: String) -> [UserItem] {
        (sync.state.views[slot]?.items ?? []).compactMap(user)
    }

    // MARK: A notification's Reply while what was kept couldn't be read yet

    /// Unlocked since the read failed: the Reply's hold reads it back first, and is kept, not said to be lost.
    @Test func aHeldReplyWaitsForTheReadAndIsKept() async {
        let store = locked(1)
        let sync = sync(store)
        await sync.restoreHeld()
        #expect(sync.hold("a", "yes"))
        #expect(await sync.outboxKept())
        #expect(store.kept.held.map(\.text) == ["from before", "yes"])
    }

    @Test func aReplyReadsBackWhatWasKeptFirst() async throws {
        let store = locked(1)
        let sync = sync(store)
        await sync.restoreHeld()
        #expect(try await sync.sendReply("a", "yes") == false)
        #expect(store.kept.held.map(\.text) == ["from before", "yes"])
    }

    @Test func aReplyStillLockedSaysItWasntKept() async {
        let store = locked(1000)
        let sync = sync(store)
        await sync.restoreHeld()
        await #expect(throws: SyncError(Sync.notKept)) { try await sync.sendReply("a", "yes") }
    }

    // MARK: The old Keychain copy

    private struct Damaged: Error {}

    private final class BrokenSecrets: SecretStore {
        var deleted: [String] = []
        func get(_: String) throws -> String? {
            throw Damaged()
        }

        func set(_: String, for _: String) throws {}
        func delete(_ key: String) throws {
            deleted.append(key)
        }
    }

    private func place() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString)/lantern-outbox.json")
    }

    /// Not readable for another reason than the lock: left alone while the app runs, and still let go of on Unpair.
    @Test func anOldKeychainCopyThatCouldntBeReadIsStillLetGoOfOnUnpair() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let secrets = BrokenSecrets()
        let box = FileOutbox(url: url, legacy: KeychainOutbox(store: secrets), locked: { false })
        #expect(try await box.load() == Kept())
        #expect(box.partlyRead)
        #expect(await box.save(Kept(held: [Held(slot: "a", text: "x", clientId: "m-1", epoch: 7, at: 5, project: nil)])))
        #expect(secrets.deleted.isEmpty, "what couldn't be read isn't let go of by a save")
        box.forget()
        #expect(secrets.deleted == ["lantern.outbox"])
    }

    // MARK: A copy that couldn't be set aside

    /// It couldn't be moved out of the way (its folder was read-only): nothing is written over it, and once it can be moved, it is,
    /// and what waits is written again.
    @Test func aCopyThatCouldntBeSetAsideIsTriedAgainAtTheNextWrite() async throws {
        let url = place()
        let folder = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
            try? FileManager.default.removeItem(at: folder)
        }
        let original = Data("not json".utf8)
        try original.write(to: url)
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        let sync = sync(FileOutbox(url: url, locked: { false }))
        await sync.restoreHeld()
        #expect(sync.hold("a", "first"))
        #expect(await sync.outboxKept() == false)
        #expect(FileManager.default.contents(atPath: url.path) == original)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        #expect(sync.hold("a", "second"))
        #expect(await sync.outboxKept())
        #expect(try await FileOutbox(url: url).load().held.map(\.text) == ["first", "second"])
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        let all = names.compactMap { FileManager.default.contents(atPath: folder.appendingPathComponent($0).path) }
        #expect(all.contains(original))
    }

    // MARK: A chat that went to sleep on the Mac

    /// Going to sleep, a chat is out of one list and back in the next: what didn't go in it stays there.
    @Test func aChatOutOfOneListOnlyKeepsWhatDidntGo() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = FakeSession(epoch: 7, features: ["sendline"])
        s.fail = ["send": LinkError.mac("Claude is busy.")]
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: [chat("a"), chat("b")])))
        await settle()
        await sync.send("a", "didn't go")
        sync.onPushed(.chats(.init(chats: [chat("b")])))
        sync.onPushed(.chats(.init(chats: [chat("a"), chat("b")])))
        sync.onPushed(.chats(.init(chats: [chat("b")])))
        sync.onPushed(.chats(.init(chats: [chat("a"), chat("b")])))
        await settle()
        #expect(mine(sync, "a").first?.failed != nil)
        #expect(sync.notSent.isEmpty)
    }

    // MARK: The review's last notes

    /// The copy that couldn't be set aside went meanwhile: nothing is in the way, so writing goes on.
    @Test func aCopyThatCouldntBeSetAsideAndIsGoneIsNoLongerInTheWay() async throws {
        let url = place()
        let folder = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
            try? FileManager.default.removeItem(at: folder)
        }
        try Data("not json".utf8).write(to: url)
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        let box = FileOutbox(url: url, locked: { false })
        _ = try await box.load()
        let kept = Kept(held: [Held(slot: "a", text: "x", clientId: "m-1", epoch: 7, at: 5, project: nil)])
        #expect(await box.save(kept) == false)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        try FileManager.default.removeItem(at: url)
        #expect(await box.save(kept))
        #expect(try await FileOutbox(url: url).load() == kept)
    }

    /// An old Keychain copy that couldn't be read is never let go of by a write, in a later run of the app either: only on Unpair.
    @Test func anOldKeychainCopyNeverReadIsntLetGoOfInALaterRun() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let secrets = BrokenSecrets()
        let kept = Kept(held: [Held(slot: "a", text: "x", clientId: "m-1", epoch: 7, at: 5, project: nil)])
        let first = FileOutbox(url: url, legacy: KeychainOutbox(store: secrets), locked: { false })
        _ = try await first.load()
        #expect(await first.save(kept))
        let next = FileOutbox(url: url, legacy: KeychainOutbox(store: secrets), locked: { false })
        #expect(try await next.load() == kept)
        #expect(await next.save(kept))
        #expect(secrets.deleted.isEmpty)
        next.forget()
        #expect(secrets.deleted == ["lantern.outbox"])
    }

    /// Unpaired while the Reply waited for what was kept to be read back: it was for that Mac, and isn't kept for the next.
    @Test func aReplyWaitingForTheReadWhenThePhoneIsUnpairedIsDropped() async {
        let store = MemoryOutbox()
        store.slow = true
        let sync = sync(store)
        let reply = Task { try await sync.sendReply("a", "yes, merge it") }
        await settle()
        await sync.forgetKept()
        store.read()
        let result = await reply.result
        #expect(throws: SyncError(Sync.unpaired)) { try result.get() }
        _ = await sync.outboxKept()
        #expect(sync.notSent.isEmpty)
        #expect(store.kept == Kept())
    }
}
