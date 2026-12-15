import Foundation
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing

/// What a third review found: what the phone kept can't be read yet (locked), and the corners around it.
@MainActor
@Suite("What the phone kept is read back, never written over, and never in the way")
struct OutboxThirdReviewTests {
    private final class Flag: @unchecked Sendable {
        var on = false
    }

    private func sync(_ store: any OutboxStore) -> Sync {
        var n = 0
        return Sync(schedule: { $0() }, now: { 100 }, newId: { n += 1
            return "m-\(n)" }, outbox: store, settleWait: .zero, retryAfter: .seconds(600))
    }

    private func connect(_ sync: Sync, _ epoch: Int, _ chats: [RemoteChat], fail: [String: any Error] = [:]) async -> FakeSession {
        let s = FakeSession(epoch: epoch, features: ["sendline", "newchatstart"])
        s.fail = fail
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: chats)))
        await settle()
        return s
    }

    private func mine(_ sync: Sync, _ slot: String) -> [UserItem] {
        (sync.state.views[slot]?.items ?? []).compactMap(user)
    }

    private func locked(_ reads: Int) -> MemoryOutbox {
        let store = MemoryOutbox([Held(slot: "a", text: "from before", clientId: "old-1", epoch: 7, at: 50, project: "web")], epoch: 7)
        store.lockedLoads = reads
        return store
    }

    // MARK: 1. Locked at launch

    /// Started in the background for a notification's Reply before the phone was unlocked, then opened: no background phase was
    /// ever reported, and what was kept is still read back once the app is in front.
    @Test func lockedAtLaunchIsReadOnceTheAppIsInFrontEvenWithNoBackgroundBefore() async {
        let store = locked(1)
        let sync = sync(store)
        await sync.restoreHeld()
        #expect(sync.readProblem == Sync.notReadYet, "Home says what was kept can't be read yet")
        sync.setAway(false)
        await settle()
        #expect(sync.readProblem == nil)
        #expect(sync.hold("a", "new"))
        #expect(await sync.outboxKept())
        #expect(store.kept.held.map(\.text) == ["from before", "new"])
    }

    @Test func lockedAtLaunchIsReadWhenTheMacConnects() async {
        let store = locked(1)
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("a", project: "web")])
        #expect(s.sentTexts == ["from before"])
    }

    @Test func lockedAtLaunchIsReadWhenAMessageIsSent() async {
        let store = locked(1)
        let sync = sync(store)
        await sync.restoreHeld()
        await sync.send("a", "new")
        await settle()
        #expect(await sync.outboxKept())
        #expect(store.kept.held.map(\.text) == ["from before", "new"])
    }

    /// Unpairing while what was kept still can't be read doesn't wait for it.
    @Test func unpairingWhileLockedDoesntWait() async throws {
        let store = locked(1000)
        let sync = sync(store)
        await sync.restoreHeld()
        #expect(sync.hold("a", "for the old Mac"))
        let done = Flag()
        Task {
            await sync.forgetKept()
            done.on = true
        }
        for _ in 0 ..< 100 where !done.on {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(done.on)
        #expect(store.kept == Kept())
    }

    private func place() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString)/lantern-outbox.json")
    }

    /// Once the phone has been unlocked, a file that can't be read isn't "locked": it is set aside, and the app goes on.
    @Test func aFileThatCantBeReadOnceUnlockedIsSetAsideNotWaitedFor() async throws {
        let url = place()
        let folder = url.deletingLastPathComponent()
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(await FileOutbox(url: url).save(Kept(held: [Held(slot: "a", text: "x", clientId: "m-7", epoch: 7, at: 5, project: nil)])))
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: url.path)
        let sync = sync(FileOutbox(url: url, locked: { false }))
        await sync.restoreHeld()
        #expect(sync.readProblem == Sync.notRead)
        #expect(sync.hold("a", "new"))
        #expect(await sync.outboxKept())
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        #expect(names.contains { $0.hasPrefix("lantern-outbox.json.unreadable-") })
    }

    // MARK: 2. Read back once

    @Test func readingBackAgainBringsNothingBack() async {
        let store = MemoryOutbox()
        store.kept = Kept(notSent: [Held(slot: "a", text: "let go", clientId: "m-5", epoch: 7, at: 5, project: nil)])
        let sync = sync(store)
        await sync.restoreHeld()
        store.failing = true
        sync.dismissNotSent("m-5")
        await sync.restoreHeld()
        #expect(sync.notSent.isEmpty)
    }

    // MARK: 3. A notification's Reply going when the phone is unpaired

    @Test func aReplyGoingWhenThePhoneIsUnpairedIsntKeptForTheNextMac() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("a")])
        s.gated = ["send"]
        let reply = Task { try? await sync.sendReply("a", "yes, merge it") }
        await settle()
        await sync.forgetKept()
        s.fail = ["send": LinkError.mac("That chat isn't open on your Mac.")]
        s.letGo()
        _ = await reply.value
        await settle()
        _ = await sync.outboxKept()
        #expect(sync.notSent.isEmpty)
        #expect(store.kept == Kept())
    }

    // MARK: 4. Its chat was closed on the Mac

    @Test func failedInAChatTheMacClosedIsUnderNotSent() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("a"), chat("b")], fail: ["send": LinkError.mac("Claude is busy.")])
        await sync.send("a", "didn't go")
        #expect(mine(sync, "a").first?.failed != nil && sync.notSent.isEmpty)
        // Gone from one list, it may only be going to sleep on the Mac: it is closed once the next list doesn't have it either.
        sync.onPushed(.chats(.init(chats: [chat("b")])))
        await settle()
        #expect(mine(sync, "a").first?.failed != nil && sync.notSent.isEmpty)
        sync.onPushed(.chats(.init(chats: [chat("b")])))
        await settle()
        #expect(!mine(sync, "a").contains { $0.text == "didn't go" })
        #expect(sync.notSent.map(\.text) == ["didn't go"])
    }

    // MARK: 5. Set aside under a name already taken

    @Test func aPartlyReadFileIsNeverWrittenOverWhenItCantBeSetAsideUnderItsName() async throws {
        let url = place()
        let folder = url.deletingLastPathComponent()
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let good = #"{"slot":"a","text":"readable","clientId":"m-7","epoch":7,"at":5,"project":"web","images":0,"tried":false}"#
        let original = Data(#"{"held":[\#(good),{"slot":1}],"epoch":7}"#.utf8)
        try original.write(to: url)
        // Another set aside in the same second.
        let now = Int(Date().timeIntervalSince1970)
        for t in now - 1 ... now + 3 {
            try Data("another".utf8).write(to: url.appendingPathExtension("unreadable-\(t)"))
        }
        let sync = sync(FileOutbox(url: url))
        await sync.restoreHeld()
        #expect(sync.hold("a", "new"))
        _ = await sync.outboxKept()
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        let kept = names.compactMap { FileManager.default.contents(atPath: folder.appendingPathComponent($0).path) }
        #expect(kept.contains(original), "what couldn't be read is still there, whole")
    }
}
