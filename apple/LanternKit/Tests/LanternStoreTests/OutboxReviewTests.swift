import Foundation
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing

/// What an independent review found could still lose or misplace a message the user sent: each case, as it happened.
@MainActor
@Suite("A message is never sent to the wrong chat, lost, or left spinning")
struct OutboxReviewTests {
    private let closed = LinkError.linkLost("The connection to your Mac closed.")

    private func sync(_ store: MemoryOutbox, ids: [String] = ["m-1", "m-2", "m-3", "m-4"], settleWait: Duration = .seconds(600),
                      retryAfter: Duration = .zero) -> Sync {
        var left = ids
        return Sync(schedule: { $0() }, now: { 100 }, newId: { left.isEmpty ? "m-x" : left.removeFirst() }, outbox: store,
                    settleWait: settleWait, retryAfter: retryAfter)
    }

    private func connect(_ sync: Sync, _ epoch: Int, _ chats: [RemoteChat]?, features: [String] = ["sendline", "newchatstart"]) async -> FakeSession {
        let s = FakeSession(epoch: epoch, features: features)
        sync.onSession(s)
        if let chats { sync.onPushed(.chats(.init(chats: chats))) }
        await settle()
        return s
    }

    private func mine(_ sync: Sync, _ slot: String) -> [UserItem] {
        (sync.state.views[slot]?.items ?? []).compactMap(user)
    }

    private func sendOp(_ slot: String, _ text: String, _ id: String) -> Request {
        .send(.init(clientId: id, slot: slot, text: text))
    }

    // MARK: 1. Never the old run's list

    /// Lantern restarted: until the new run lists its chats, the old run's list says nothing of where a message goes, however long
    /// that takes. Then it goes to the chat with its conversation, under that chat's new name.
    @Test func waitsForTheNewRunsListBeforeItGoesAnywhere() async throws {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", project: "web", session: "conv-1"), chat("s1", project: "web", session: "conv-9")])
        sync.hold("s3", "for the release chat")
        let restarted = await connect(sync, 8, nil)
        try await Task.sleep(for: .milliseconds(4300))
        await settle()
        #expect(restarted.ops("send").isEmpty, "never to s3 of the new run: it may be another chat now")
        sync.onPushed(.chats(.init(chats: [chat("s1", project: "web", session: "conv-1")])))
        await settle()
        #expect(restarted.ops("send") == [sendOp("s1", "for the release chat", "m-1")])
    }

    /// The new run lists its chats as it restores them: one whose chat isn't listed yet waits, and goes once it is.
    @Test func waitsForAChatTheRestartedMacListsLater() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", project: "web", session: "conv-1")])
        sync.hold("s3", "and add tests")
        let restarted = await connect(sync, 8, [chat("s1", project: "web", session: "conv-5")])
        #expect(restarted.ops("send").isEmpty && sync.notSent.isEmpty)
        #expect(mine(sync, "s3").first?.held == true)
        sync.onPushed(.chats(.init(chats: [chat("s1", project: "web", session: "conv-5"), chat("s2", project: "web", session: "conv-1")])))
        await settle()
        #expect(restarted.ops("send") == [sendOp("s2", "and add tests", "m-1")])
    }

    /// Settled with no chat for it, it waits under Not sent; should its chat be listed after all, it goes there by itself.
    @Test func notSentGoesByItselfOnceItsChatIsListed() async {
        let store = MemoryOutbox()
        let sync = sync(store, settleWait: .zero)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", project: "web", session: "conv-1")])
        sync.hold("s3", "and add tests")
        let restarted = await connect(sync, 8, [chat("s1", project: "web", session: "conv-5")])
        await settle()
        #expect(sync.notSent.map(\.text) == ["and add tests"])
        sync.onPushed(.chats(.init(chats: [chat("s1", project: "web", session: "conv-5"), chat("s4", project: "web", session: "conv-1")])))
        await settle()
        #expect(restarted.ops("send") == [sendOp("s4", "and add tests", "m-1")])
        #expect(sync.notSent.isEmpty)
    }

    // MARK: 2. Nothing vanishes

    /// Photos aren't kept past the app: after a relaunch and a Mac restart, the message is under Not sent, saying so, and kept.
    @Test func withPhotosAfterARelaunchIsUnderNotSentNotGone() async {
        let store = MemoryOutbox([Held(slot: "s3", text: "what is this?", clientId: "m-5", epoch: 7, at: 50, project: "web", session: "conv-1", images: 2)], epoch: 7)
        let sync = sync(store)
        await sync.restoreHeld()
        let back = await connect(sync, 8, [chat("s1", project: "web", session: "conv-1")], features: ["sendline", "images"])
        #expect(back.ops("send").isEmpty)
        #expect(sync.notSent.map(\.clientId) == ["m-5"])
        #expect(store.kept.notSent.map(\.clientId) == ["m-5"])
    }

    /// Refused by the Mac, it says why in its chat; and killing the app doesn't lose it: it is under Not sent the next time.
    @Test func refusedIsKeptPastTheApp() async {
        let store = MemoryOutbox()
        let first = sync(store)
        await first.restoreHeld()
        let s = await connect(first, 7, [chat("a")])
        s.fail = ["send": LinkError.mac("This chat has stopped.")]
        await first.send("a", "deploy it")
        #expect(mine(first, "a").first?.failed == "This chat has stopped.")
        // Shown in its chat already: not on Home too while the app runs.
        #expect(first.notSent.isEmpty)
        await first.outboxKept()
        let again = sync(store, ids: ["m-9"])
        await again.restoreHeld()
        #expect(again.notSent.map(\.text) == ["deploy it"])
        #expect(again.notSent.first?.why == "This chat has stopped.")
    }

    // MARK: 3. Never left spinning

    /// The Mac took it and told of it, and the link went before its answer came: it went, and isn't sent again.
    @Test func toldOfByTheMacItWentEvenWhenItsAnswerWasLost() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("a")])
        s.gated = ["send"]
        s.fail = ["send": closed]
        Task { await sync.send("a", "ship it") }
        await settle()
        sync.onPushed(.event(.init(event: .userText(.init(at: 120, sentBy: "phone-x:m-1", text: "ship it")), seq: 1, slot: "a")))
        s.letGo()
        await settle()
        sync.flush()
        let back = await connect(sync, 7, [chat("a")])
        #expect(back.ops("send").isEmpty)
        #expect(mine(sync, "a").count == 1 && mine(sync, "a").first?.sending == false && mine(sync, "a").first?.held == false)
        #expect(store.kept.held.isEmpty)
    }

    /// Lantern restarted after taking it, so the chat's history tells of it with no id: sent again, the Mac says it has it, and the
    /// chat shows it once.
    @Test func sentAgainAfterARestartIsShownOnce() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", session: "conv-1")])
        sync.hold("s3", "ship it")
        let back = FakeSession(epoch: 8, features: ["sendline"])
        sync.onSession(back)
        sync.onPushed(.reset(.init(done: true, events: [.userText(.init(at: 150, text: "ship it"))], hidden: 0, page: 0, seq: 3, slot: "s1")))
        sync.onPushed(.chats(.init(chats: [chat("s1", session: "conv-1")])))
        await settle()
        sync.flush()
        #expect(back.ops("send") == [sendOp("s1", "ship it", "m-1")])
        #expect(mine(sync, "s1").map(\.text) == ["ship it"])
        #expect(mine(sync, "s1").allSatisfy { !$0.sending && !$0.held })
    }

    /// The Mac didn't answer in time but the link is up: it is asked again by itself, by the same id.
    @Test func notAnsweredInTimeIsAskedAgainWhileTheLinkIsUp() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("a")])
        s.failOnce = ["send": LinkError.noReply]
        await sync.send("a", "ship it")
        await settle()
        sync.flush()
        #expect(s.ops("send") == [sendOp("a", "ship it", "m-1"), sendOp("a", "ship it", "m-1")])
        #expect(mine(sync, "a").first?.held == false && mine(sync, "a").first?.sending == false)
    }

    // MARK: 4. Nothing written over what is kept before it is read

    /// A new run's welcome (or anything else) before what was kept is read back doesn't write over it.
    @Test func whatWasKeptIsntWrittenOverBeforeItIsRead() async {
        let store = MemoryOutbox([Held(slot: "a", text: "kept", clientId: "m-5", epoch: 7, at: 50, project: nil)], epoch: 7)
        let sync = sync(store)
        _ = await connect(sync, 8, [chat("a")])
        await settle()
        #expect(store.kept.held.map(\.clientId) == ["m-5"])
    }

    // MARK: 6. Starts are kept

    /// A new chat asked for as the link went, and the app closed: it is there again, and asked for again by the same start.
    @Test func aStartLostWithTheLinkIsKeptPastTheApp() async {
        let store = MemoryOutbox()
        let first = sync(store)
        await first.restoreHeld()
        let s = await connect(first, 7, [])
        s.fail = ["new_chat": closed]
        first.startChat(id: "start-1", project: "/p", projectName: "web", text: "build it")
        await settle()
        await first.outboxKept()
        let again = sync(store, ids: ["m-9"])
        await again.restoreHeld()
        again.flush()
        #expect(again.state.starts.map(\.text) == ["build it"])
        let back = FakeSession(epoch: 7, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["sendline", "newchatstart"])
        again.onSession(back)
        again.onPushed(.chats(.init(chats: [])))
        await settle()
        #expect(back.ops("new_chat") == [.newChat(.init(project: "/p", startId: "start-1", text: ""))])
        #expect(back.sentTexts == ["build it"])
    }

    // MARK: 7. Smaller ones

    /// Sent from Not sent to another chat, it goes under a new id: the old one may be the Mac's already, which would take it as sent.
    @Test func sentFromNotSentGoesUnderANewId() async {
        let store = MemoryOutbox([], epoch: 7)
        let sync = sync(store, ids: ["m-1", "m-2"], settleWait: .zero)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", project: "web")])
        sync.hold("s3", "add tests")
        let back = await connect(sync, 8, [chat("s1", project: "web", session: "conv-2")])
        await settle()
        #expect(sync.notSent.map(\.clientId) == ["m-1"])
        await sync.sendNotSent("m-1", to: "s1")
        #expect(back.ops("send") == [sendOp("s1", "add tests", "m-2")])
    }

    /// The chat's conversation changed (cleared, or a new one): what waits follows it.
    @Test func followsItsChatsConversationWhenItChanges() async {
        let store = MemoryOutbox()
        let sync = sync(store)
        await sync.restoreHeld()
        let s = await connect(sync, 7, [chat("s2", session: "conv-1")])
        // Still going (the Mac hasn't answered) when the chat's conversation changes.
        s.gated = ["send"]
        sync.hold("s2", "and add tests")
        sync.onPushed(.chats(.init(chats: [chat("s2", session: "conv-1")])))
        await settle()
        #expect(s.sentTexts == ["and add tests"])
        sync.onPushed(.chats(.init(chats: [chat("s2", session: "conv-2")])))
        await settle()
        #expect(store.kept.held.first?.session == "conv-2")
        s.letGo()
    }

    /// Two chats with one conversation (a thread before its own start): which one it was for can't be told, so the user picks.
    @Test func twoChatsWithItsConversationArentGuessedBetween() async {
        let store = MemoryOutbox()
        let sync = sync(store, settleWait: .zero)
        await sync.restoreHeld()
        _ = await connect(sync, 7, [chat("s3", session: "conv-1")])
        sync.hold("s3", "for the lead")
        let back = await connect(sync, 8, [chat("s1", session: "conv-1"), chat("s2", session: "conv-1")])
        await settle()
        #expect(back.ops("send").isEmpty)
        #expect(sync.notSent.map(\.text) == ["for the lead"])
    }
}

/// Where the phone keeps what waits for the Mac: a file of its own, as big as it needs, read back whole.
@MainActor
@Suite("What waits for the Mac is kept in a file")
struct FileOutboxTests {
    private func place() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString)/lantern-outbox.json")
    }

    private func many(_ n: Int) -> [Held] {
        (0 ..< n).map { Held(slot: "a", text: String(repeating: "long message ", count: 400), clientId: "m-\($0)", epoch: 7, at: $0, project: "web") }
    }

    @Test func keepsEveryMessageWholeAndReadsItBack() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let kept = Kept(held: many(250), epoch: 7, notSent: many(3))
        #expect(await FileOutbox(url: url).save(kept))
        #expect(try await FileOutbox(url: url).load() == kept)
    }

    @Test func readsWhatAnOlderBuildKeptInTheKeychainAndLetsItGoOnceInTheFile() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let secrets = MemorySecrets()
        let old = Kept(held: many(2), epoch: 7)
        #expect(await KeychainOutbox(store: secrets).save(old))
        let box = FileOutbox(url: url, legacy: KeychainOutbox(store: secrets))
        let read = try await box.load()
        #expect(read.held == old.held && read.epoch == 7)
        #expect(await box.save(read))
        #expect(try await KeychainOutbox(store: secrets).load() == Kept())
        #expect(try await FileOutbox(url: url).load() == read)
    }

    @Test func anUnreadableFileIsPutAsideNotWrittenOver() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: url)
        #expect(try await FileOutbox(url: url).load() == Kept())
        let left = try FileManager.default.contentsOfDirectory(atPath: url.deletingLastPathComponent().path)
        #expect(left.contains { $0.hasPrefix("lantern-outbox.json.unreadable-") })
    }

    @Test func isLeftOutOfBackupsAndForgettingTakesACopyPutAsideToo() async throws {
        let url = place()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let box = FileOutbox(url: url)
        #expect(await box.save(Kept(held: many(1), epoch: 7)))
        #expect(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        try Data("not json".utf8).write(to: url.appendingPathExtension("unreadable-1"))
        box.forget()
        #expect(try FileManager.default.contentsOfDirectory(atPath: url.deletingLastPathComponent().path).isEmpty)
    }

    /// Unpaired while a write was still on its way: it doesn't land after the outbox was wiped, and no new chat is kept.
    @Test func nothingWrittenBeforeUnpairingLandsAfterIt() async {
        let store = MemoryOutbox()
        var n = 0
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { n += 1
            return "m-\(n)" }, outbox: store)
        await sync.restoreHeld()
        store.slowSave = true
        sync.hold("a", "for the old Mac")
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "a new chat", images: [])
        await settle()
        // Still writing them down when the phone is unpaired.
        let forgetting = Task { await sync.forgetKept() }
        await settle()
        store.finishSave()
        await forgetting.value
        _ = await sync.outboxKept()
        #expect(store.kept == Kept())
        #expect(sync.notSent.isEmpty && sync.state.starts.isEmpty)
    }

    /// The phone couldn't write it down (full, or locked): it says so, so the user doesn't close the app on it, until a write works.
    @Test func aWriteThatFailsIsSaidUntilOneWorks() async {
        let store = MemoryOutbox()
        store.failing = true
        var n = 0
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { n += 1
            return "m-\(n)" }, outbox: store)
        await sync.restoreHeld()
        #expect(sync.hold("a", "kept?"))
        #expect(await sync.outboxKept() == false)
        #expect(sync.keepProblem == Sync.notKept)
        store.failing = false
        _ = sync.hold("a", "and this")
        #expect(await sync.outboxKept())
        #expect(sync.keepProblem == nil)
        #expect(store.kept.held.map(\.text) == ["kept?", "and this"])
    }
}
