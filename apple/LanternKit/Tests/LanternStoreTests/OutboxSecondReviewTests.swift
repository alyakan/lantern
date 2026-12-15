import Foundation
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing

/// What a second review found could still lose, hide or misplace a message the user sent: each case, as it happened.
@MainActor
@Suite("A message that didn't go stays where the user can see it, for the Mac it was written for")
struct OutboxSecondReviewTests {
    private let closed = LinkError.linkLost("The connection to your Mac closed.")

    private func sync(_ store: any OutboxStore, settleWait: Duration = .zero) -> Sync {
        var n = 0
        return Sync(schedule: { $0() }, now: { 100 }, newId: { n += 1
            return "m-\(n)" }, outbox: store, settleWait: settleWait, retryAfter: .seconds(600))
    }

    private func connect(_ sync: Sync, _ epoch: Int, _ chats: [RemoteChat], features: [String] = ["sendline", "newchatstart"],
                         fail: [String: any Error] = [:]) async -> FakeSession {
        let s = FakeSession(epoch: epoch, features: features)
        s.fail = fail
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: chats)))
        await settle()
        return s
    }

    private func mine(_ sync: Sync, _ slot: String) -> [UserItem] {
        (sync.state.views[slot]?.items ?? []).compactMap(user)
    }

    // MARK: 1. What was sent from a start's page after a refused first message

    @Test func sentFromAStartsPageAfterARefusedFirstMessageIsKeptUnderNotSent() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [], fail: ["send": LinkError.mac("Those photos didn't check out.")])
        var made: CheckedContinuation<JSONValue?, any Error>?
        s.newChat = { try await withCheckedThrowingContinuation { made = $0 } }
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        await settle()
        sync.queueStart("start-1", "two")
        sync.queueStart("start-1", "three")
        made?.resume(returning: json(#"{"slot":"s9"}"#))
        await settle()
        _ = await sync.outboxKept()
        #expect(s.sentTexts == ["one"])
        // Each says it didn't go in the chat, and is kept should the app close.
        #expect(mine(sync, "s9").map { $0.failed != nil } == [true, true, true])
        #expect(store.kept.notSent.map(\.text) == ["one", "two", "three"])
        #expect(store.kept.held.isEmpty)
        let again = self.sync(store)
        await again.restoreHeld()
        #expect(again.notSent.map(\.text) == ["one", "two", "three"])
    }

    // MARK: 2. A refused message whose chat was let go of

    /// Closing more chats than are kept doesn't let go of one that shows a message that didn't go: it stays there, with Try again.
    @Test func refusedStaysInItsChatWhenOtherChatsAreOpenedAndClosed() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let slots = ["a", "b", "c", "d", "e"]
        _ = await connect(sync, 7, slots.map { chat($0) }, fail: ["send": LinkError.mac("That chat isn't open on your Mac.")])
        sync.follow("a")
        await sync.send("a", "refused")
        #expect(mine(sync, "a").first?.failed != nil)
        #expect(sync.notSent.isEmpty, "shown in its chat, so not on Home as well")
        sync.unfollow("a")
        for slot in slots.dropFirst() {
            sync.follow(slot)
            sync.unfollow(slot)
        }
        #expect(mine(sync, "a").first?.failed != nil)
        #expect(sync.notSent.isEmpty)
    }

    // MARK: 3. Try again after Lantern restarted

    @Test func failedInAnEarlierMacRunLeavesItsChatForNotSentAndIsNeverRetriedThere() async {
        let store = MemoryOutbox()
        let sync = sync(store, settleWait: .seconds(600))
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s2", project: "web", session: "conv-A")], fail: ["send": LinkError.mac("Claude is busy.")])
        sync.follow("s2")
        await sync.send("s2", "for chat A")
        #expect(mine(sync, "s2").first?.failed != nil)
        // Lantern restarted: s2 is another chat now.
        let restarted = await connect(sync, 8, [chat("s2", project: "web", session: "conv-B")])
        #expect(!mine(sync, "s2").contains { $0.text == "for chat A" })
        #expect(sync.notSent.map(\.text) == ["for chat A"])
        await sync.retry("s2", itemId: "local-m-1")
        await settle()
        #expect(restarted.ops("send").isEmpty)
    }

    // MARK: 4. A file that can't be read yet

    private func place() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString)/lantern-outbox.json")
    }

    /// Opened in the background before the phone was first unlocked: the file is there but can't be read. Nothing is written over
    /// it; it is read once it can be (back in front), and what was written meanwhile is added to it.
    @Test func aFileThatCantBeReadYetIsNeverWrittenOver() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let before = Held(slot: "a", text: "from before", clientId: "old-1", epoch: 7, at: 50, project: "web")
        #expect(await FileOutbox(url: url).save(Kept(held: [before], epoch: 7)))
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: url.path)
        // Locked: the phone hasn't been unlocked since it started.
        let sync = sync(FileOutbox(url: url, locked: { true }))
        await sync.restoreHeld()
        #expect(sync.hold("a", "written meanwhile"))
        await settle()
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        sync.setAway(true)
        sync.setAway(false)
        await settle()
        #expect(await sync.outboxKept())
        #expect(try await FileOutbox(url: url).load().held.map(\.text) == ["from before", "written meanwhile"])
    }

    /// A file that is there but can't be made sense of: what can be read of it is kept, and the phone says some couldn't be.
    @Test func aFileThatCantAllBeReadKeepsWhatItCanAndSaysSo() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let good = #"{"slot":"a","text":"readable","clientId":"m-7","epoch":7,"at":5,"project":"web","projectKnown":true,"images":0,"tried":false}"#
        try Data(#"{"held":[\#(good),{"slot":1}],"epoch":7}"#.utf8).write(to: url)
        let sync = sync(FileOutbox(url: url))
        await sync.restoreHeld()
        #expect(sync.readProblem == Sync.notRead)
        #expect(sync.state.views["a"]?.items.compactMap(user).map(\.text) == ["readable"])
        #expect(await sync.outboxKept())
        #expect(try await FileOutbox(url: url).load().held.map(\.text) == ["readable"])
        let aside = try FileManager.default.contentsOfDirectory(atPath: url.deletingLastPathComponent().path)
        #expect(aside.contains { $0.hasPrefix("lantern-outbox.json.unreadable-") })
    }

    // MARK: 5. Unpaired while a message was going

    @Test func goingWhenThePhoneIsUnpairedIsntKeptForTheNextMac() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("a")])
        s.gated = ["send"]
        Task { await sync.send("a", "for the old Mac") }
        await settle()
        await sync.forgetKept()
        // The connection closes under it.
        s.fail = ["send": closed]
        s.letGo()
        await settle()
        _ = await sync.outboxKept()
        #expect(sync.notSent.isEmpty)
        #expect(store.kept == Kept())
    }

    @Test func aStartsChatMadeAfterThePhoneWasUnpairedBringsNothingBack() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [])
        var made: CheckedContinuation<JSONValue?, any Error>?
        s.newChat = { try await withCheckedThrowingContinuation { made = $0 } }
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        await settle()
        sync.queueStart("start-1", "two")
        await sync.forgetKept()
        made?.resume(returning: json(#"{"slot":"s9"}"#))
        await settle()
        _ = await sync.outboxKept()
        #expect(sync.notSent.isEmpty && sync.state.starts.isEmpty)
        #expect(store.kept == Kept())
        #expect(s.ops("send").isEmpty)
    }

    // MARK: Smaller ones

    /// Read back once a connection is already up, a start asked of another Mac run says so at once instead of looking stuck.
    @Test func aStartReadBackWhileConnectedToAnotherRunSaysSoAtOnce() async {
        let start = HeldStart(id: "start-1", project: "/p", projectName: "web", text: "hi", queued: [], clientId: "m-9", at: 5,
                              choice: .init(), images: 0, asked: true, askedOf: 7)
        let store = MemoryOutbox()
        store.kept = Kept(held: [], epoch: 7, starts: [start])
        let sync = sync(store)
        let s = await connect(sync, 8, [])
        await sync.restoreHeld()
        await settle()
        sync.flush()
        #expect(sync.state.starts.first?.problem == Sync.startUnsure)
        #expect(s.ops("new_chat").isEmpty)
    }

    @Test func aStartReadBackWhileConnectedToAMacThatCantTellAStartAskedTwiceSaysSo() async {
        let start = HeldStart(id: "start-1", project: "/p", projectName: "web", text: "hi", queued: [], clientId: "m-9", at: 5,
                              choice: .init(), images: 0, asked: true, askedOf: 7)
        let store = MemoryOutbox()
        store.kept = Kept(held: [], epoch: 7, starts: [start])
        let sync = sync(store)
        let s = await connect(sync, 7, [], features: ["sendline"])
        await sync.restoreHeld()
        await settle()
        sync.flush()
        #expect(sync.state.starts.first?.problem == Sync.startMaybe)
        #expect(s.ops("new_chat").isEmpty)
    }
}
