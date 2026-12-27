import LanternLink
import LanternProtocol
import LanternStore
import LanternSync
import Testing

private func subscribe(_ slot: String, after: Int, epoch: Int) -> Request {
    .subscribe(.init(after: after, epoch: epoch, slot: slot))
}

private func send(_ slot: String, _ text: String, _ id: String = "m-1", images: [RemoteImage]? = nil) -> Request {
    .send(.init(clientId: id, images: images, slot: slot, text: text))
}

private let question: RemoteEvent = .permissionRequested(.init(input: .object([:]), requestId: "q1", toolName: "AskUserQuestion"))

@MainActor
@Suite("The phone's sync")
struct SyncTests {
    @Test func refreshesPendingApprovalsAfterReplaySoAnsweredRequestsCannotBeAnsweredAgain() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7, answers: ["list_waiting": .array([])]))
        await settle()
        r.sync.onPushed(.reset(.init(done: true, events: [.permissionRequested(.init(input: .object([:]), requestId: "old", toolName: "Bash"))], hidden: 0, page: 0, seq: 20, slot: "a")))
        await settle()
        r.frame()
        #expect(prompt(r.items().first)?.state == .withdrawn)
    }

    @Test func asksTheMacForHighlightsWhenAPageIsOpenedAndAgainEachTimeTheChatIsFollowed() async {
        let r = Rig()
        let first = FakeSession(epoch: 7, features: ["highlights"])
        r.sync.onSession(first)
        r.sync.highlighted = ["a"]
        await settle()
        #expect(first.ops("set_highlights") == [.setHighlights(.init(on: true, slot: "a"))])
        r.sync.follow("a")
        r.sync.follow("b")
        await settle()
        // Again when followed, for the Mac may have started again; nothing about a chat whose page was never opened.
        #expect(first.ops("set_highlights") == Array(repeating: .setHighlights(.init(on: true, slot: "a")), count: 2))
    }

    /// An older Mac ends the connection at a request it doesn't know; updated, it is asked then.
    @Test func asksNothingOfAMacWithoutHighlightsUntilItHasThem() async {
        let r = Rig()
        let older = FakeSession(epoch: 7, answers: ["list_waiting": .array([])])
        r.sync.onSession(older)
        r.sync.highlighted = ["a"]
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(.chats(.init(chats: [chat("a")])))
        r.sync.onPushed(delta(12, "hi"))
        r.sync.onHeartbeat(older)
        await settle()
        #expect(older.ops("set_highlights").isEmpty)
        let updated = FakeSession(epoch: 8, features: ["highlights"])
        r.sync.onSession(updated)
        await settle()
        #expect(updated.ops("set_highlights") == [.setHighlights(.init(on: true, slot: "a"))])
    }

    /// A follow asked before a restarted Mac lists its chats is refused, and the beat that follows the chat again says it then:
    /// the first asking was refused too.
    @Test func tellsTheMacAgainOnceABeatFollowsAChatAgain() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7, features: ["highlights"]))
        r.sync.highlighted = ["a"]
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(history(seq: 40, done: true))
        r.frame()
        let restarted = FakeSession(epoch: 8, answers: ["list_waiting": .array([])], features: ["highlights"])
        let refused = LinkError.mac("That chat isn\u{2019}t open on your Mac.")
        restarted.failOnce = ["subscribe": refused, "set_highlights": refused]
        r.sync.onSession(restarted)
        await settle()
        r.frame()
        let before = restarted.ops("set_highlights").count
        restarted.failOnce = ["subscribe": refused]
        r.sync.onHeartbeat(restarted)
        await settle()
        #expect(restarted.ops("set_highlights").count == before, "not while the chat can\u{2019}t be followed")
        r.sync.onHeartbeat(restarted)
        await settle()
        #expect(restarted.ops("set_highlights").count == before + 1)
    }

    @Test func tellsTheMacAgainOnEachBeatThatAsksAfterAChat() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])], features: ["highlights"])
        r.sync.onSession(s)
        r.sync.highlighted = ["a"]
        r.sync.follow("a")
        r.sync.follow("b")
        await settle()
        // Loaded, so the beat asks after it (one not loaded is followed again instead).
        r.sync.onPushed(history(seq: 40, done: true))
        r.frame()
        let before = s.ops("set_highlights").count
        s.silent = ["subscribe"]
        r.sync.onHeartbeat(s)
        await settle()
        #expect(s.ops("subscribe").contains(subscribe("a", after: 40, epoch: 7)))
        #expect(s.ops("set_highlights").count == before + 1)
        #expect(s.ops("set_highlights").last == .setHighlights(.init(on: true, slot: "a")))
    }

    /// A chat that is listed for the first time, or has woken, may have a claude starting that hasn\u{2019}t been told: nothing
    /// else says so for a chat that isn\u{2019}t on screen.
    @Test func tellsTheMacOfAChatNewlyListedOrWoken() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])], features: ["highlights"])
        r.sync.onSession(s)
        r.sync.highlighted = ["a", "c"]
        await settle()
        var told = s.ops("set_highlights").count
        let listed = { (statuses: [(String, ChatStatus)]) -> [Request] in
            r.sync.onPushed(.chats(.init(chats: statuses.map { chat($0.0, status: $0.1) })))
            await settle()
            defer { told = s.ops("set_highlights").count }
            return Array(s.ops("set_highlights").dropFirst(told))
        }
        let a = Request.setHighlights(.init(on: true, slot: "a"))
        #expect(await listed([("a", .asleep), ("b", .idle)]) == [a])
        #expect(await listed([("a", .asleep), ("b", .idle)]).isEmpty)
        #expect(await listed([("a", .idle), ("b", .idle)]) == [a])
        #expect(await listed([("a", .working), ("b", .idle)]).isEmpty)
        // The Mac started again: its chats are new to it, whatever the phone last saw of them.
        let again = FakeSession(epoch: 8, answers: ["list_waiting": .array([])], features: ["highlights"])
        r.sync.onSession(again)
        await settle()
        told = 0
        let before = again.ops("set_highlights").count
        r.sync.onPushed(.chats(.init(chats: [chat("a", status: .working)])))
        await settle()
        #expect(again.ops("set_highlights").count == before + 1)
    }

    @Test func appliesStreamedPiecesOnceAFrameNotOneRedrawEach() {
        let r = Rig()
        let before = r.sync.revision
        for i in 1 ... 50 { r.sync.onPushed(delta(i, "x")) }
        #expect(r.sync.revision == before)
        r.frame()
        #expect(r.sync.revision == before + 1)
        #expect(r.items().first?.text == String(repeating: "x", count: 50))
    }

    /// The app's own scheduler waits for the next frame, as requestAnimationFrame did in the RN app: what comes in a burst is
    /// drawn once, not piece by piece as it lands (which flashed in a busy chat).
    @Test func theAppsScheduleWaitsForTheNextFrame() async throws {
        let sync = Sync()
        let before = sync.revision
        let clock = ContinuousClock()
        let start = clock.now
        for i in 1 ... 50 { sync.onPushed(delta(i, "x")) }
        await settle()
        // Under the whole suite the main actor can be busy past a frame: "not drawn yet" only holds inside one.
        if clock.now - start < Sync.drawEvery { #expect(sync.revision == before) }
        let deadline = start + .seconds(2)
        while sync.revision == before, clock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
        #expect(sync.revision == before + 1)
    }

    @Test func followsAChatFromWhereItWasWhenAConnectionComesBackInTheMacsEpoch() async {
        let r = Rig()
        let first = FakeSession(epoch: 7)
        r.sync.onSession(first)
        r.sync.follow("a")
        await settle()
        #expect(first.asked.contains(subscribe("a", after: 0, epoch: 7)))
        r.sync.onPushed(delta(12, "hi"))
        r.frame()
        let second = FakeSession(epoch: 7)
        r.sync.onSession(second)
        await settle()
        #expect(second.asked.contains(subscribe("a", after: 12, epoch: 7)))
    }

    @Test func aChatIsCatchingUpUntilTheMacAnswersItsLatestFollow() async {
        let r = Rig()
        let s = FakeSession(epoch: 7)
        s.gated = ["subscribe"]
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        #expect(r.sync.catchingUp["a"] != nil)
        // Followed again (the link came back) before the first answer: the first answer doesn't end the second.
        r.sync.onStillUp(s)
        await settle()
        s.letGo()
        await settle()
        #expect(r.sync.catchingUp["a"] != nil)
        s.letGo()
        await settle()
        #expect(r.sync.catchingUp["a"] == nil)
    }

    @Test func letsGoOfOpenChatsWhileInTheBackAndFollowsThemAgainFromWhereTheyWere() async {
        let r = Rig()
        let s = FakeSession(epoch: 7)
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(delta(12, "hi"))
        r.frame()
        r.sync.setAway(true)
        await settle()
        #expect(s.asked.contains(.unsubscribe(.init(slot: "a"))))
        // A connection that comes up while away follows nothing; one opened while away waits too.
        let away = FakeSession(epoch: 7)
        r.sync.onSession(away)
        r.sync.follow("b")
        await settle()
        #expect(away.ops("subscribe").isEmpty)
        // Back in front: nothing until the link is known to work, then both, the first from where it was.
        r.sync.setAway(false)
        await settle()
        #expect(away.ops("subscribe").isEmpty)
        r.sync.onStillUp(away)
        await settle()
        #expect(away.asked.contains(subscribe("a", after: 12, epoch: 7)))
        #expect(away.asked.contains(subscribe("b", after: 0, epoch: 7)))
        // A link dialled again meanwhile is the new one's to follow: the old one's word is ignored.
        let before = away.asked.count
        r.sync.onStillUp(s)
        await settle()
        #expect(away.asked.count == before)
    }

    /// One screen of a chat can take another's place (a thread opened over its chat): the new one comes before the old one goes.
    @Test func aChatStaysFollowedUntilItsLastScreenGoes() async {
        let r = Rig()
        let s = FakeSession(epoch: 7)
        r.sync.onSession(s)
        r.sync.follow("a")
        r.sync.follow("a")
        r.sync.unfollow("a")
        await settle()
        #expect(!s.asked.contains(.unsubscribe(.init(slot: "a"))))
        r.sync.unfollow("a")
        await settle()
        #expect(s.asked.contains(.unsubscribe(.init(slot: "a"))))
    }

    @Test func aScreenThatSaysItLeftTwiceDoesntTakeAnothersChatWithIt() async {
        let r = Rig()
        let s = FakeSession(epoch: 7)
        r.sync.onSession(s)
        r.sync.follow("a", screen: "under")
        r.sync.follow("a", screen: "seen")
        r.sync.unfollow("a", screen: "under")
        r.sync.unfollow("a", screen: "under")
        await settle()
        #expect(!s.asked.contains(.unsubscribe(.init(slot: "a"))))
        r.sync.unfollow("a", screen: "seen")
        await settle()
        #expect(s.asked.contains(.unsubscribe(.init(slot: "a"))))
    }

    @Test func aHeartbeatQuietlyFollowsAgainFromWhereItWasAndAsksWhatWaits() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])])
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(delta(12, "hi"))
        let before = s.asked.count
        r.sync.onHeartbeat(s)
        #expect(r.sync.catchingUp["a"] == nil)
        await settle()
        let asked = s.asked.dropFirst(before)
        #expect(asked.contains(subscribe("a", after: 12, epoch: 7)))
        #expect(asked.contains(.listWaiting))
        r.sync.setAway(true)
        await settle()
        let then = s.asked.count
        r.sync.onHeartbeat(s)
        await settle()
        #expect(s.asked.count == then)
    }

    /// A chat whose history is still coming isn't asked for whole again on every beat.
    @Test func aHeartbeatLeavesAChatStillLoadingAlone() async {
        let r = Rig()
        let s = FakeSession(epoch: 7)
        s.gated = ["subscribe"]
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        r.sync.onHeartbeat(s)
        await settle()
        #expect(s.ops("subscribe") == [subscribe("a", after: 0, epoch: 7)])
        s.letGo()
    }

    /// Lantern restarting lists the chats it restores a moment after the phone is back, so a follow asked before that is
    /// refused. The chat still shows what it had, and nothing would be pushed about it until it was opened again.
    @Test func aFollowRefusedAfterTheMacRestartedIsTriedAgainOnTheNextBeat() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(history(seq: 40, done: true))
        r.frame()
        let restarted = FakeSession(epoch: 8, answers: ["list_waiting": .array([])])
        restarted.failOnce = ["subscribe": LinkError.mac("That chat isn't open on your Mac.")]
        r.sync.onSession(restarted)
        await settle()
        r.frame()
        #expect(restarted.ops("subscribe").count == 1)
        r.sync.onHeartbeat(restarted)
        // Quietly: no "catching up" line comes and goes under a chat for it.
        #expect(r.sync.catchingUp["a"] == nil)
        await settle()
        #expect(restarted.ops("subscribe") == [subscribe("a", after: 0, epoch: 8), subscribe("a", after: 0, epoch: 8)])
    }

    @Test func aChatThatCouldntLoadKeepsSayingSoUntilABeatGetsIt() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])], fail: ["subscribe": "Your Mac didn't answer in time."])
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        r.frame()
        r.sync.onHeartbeat(s)
        await settle()
        r.frame()
        #expect(s.ops("subscribe").count == 2)
        #expect(r.state.views["a"]?.loadError == "Your Mac didn't answer in time.")
        s.fail = [:]
        r.sync.onHeartbeat(s)
        await settle()
        r.frame()
        #expect(s.ops("subscribe").count == 3)
        #expect(r.state.views["a"]?.loadError == nil)
    }

    @Test func historyThatStoppedPartWayIsAskedForAgainOnceNoPageHasComeForABeat() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])])
        r.sync.onSession(s)
        r.sync.follow("a")
        await settle()
        r.sync.onPushed(history(seq: 900, done: false))
        r.sync.onHeartbeat(s)
        await settle()
        #expect(s.ops("subscribe").count == 1, "a page just came: the rest may be on its way")
        r.sync.onHeartbeat(s)
        await settle()
        #expect(s.ops("subscribe") == [subscribe("a", after: 0, epoch: 7), subscribe("a", after: 0, epoch: 7)])
    }

    private func history(seq: Int, done: Bool) -> ServerMessage {
        .reset(.init(done: done, events: [.userText(.init(at: 1, sentBy: "desktop", text: "first"))], hidden: 0, page: 0, seq: seq, slot: "a"))
    }

    @Test func keepsTheLastFewClosedChatsAndLetsOlderOnesGo() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        let slots = ["a", "b", "c", "d", "e", "f"]
        for s in slots {
            r.sync.follow(s)
            r.sync.onPushed(delta(1, s, slot: s))
        }
        r.frame()
        for s in slots { r.sync.unfollow(s) }
        r.frame()
        #expect(r.state.views.keys.sorted() == ["c", "d", "e", "f"])
        // One opened again asks from the start.
        let again = FakeSession(epoch: 7)
        r.sync.onSession(again)
        r.sync.follow("a")
        await settle()
        #expect(again.asked.contains(subscribe("a", after: 0, epoch: 7)))
    }

    @Test func sendsAMessageThatDidntGoAgainUnderItsOwnIdInItsOwnPlace() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7, fail: ["send": "Your Mac didn't answer in time."]))
        await r.sync.send("a", "ship it")
        r.frame()
        #expect(user(r.items().first)?.failed == "Your Mac didn't answer in time.")
        let ok = FakeSession(epoch: 7)
        r.sync.onSession(ok)
        await r.sync.retry("a", itemId: "local-m-1")
        r.frame()
        #expect(ok.asked.contains(send("a", "ship it")))
        #expect(r.items().count == 1)
        #expect(user(r.items().first)?.failed == nil)
    }

    @Test func neverLetsGoOfAClosedChatsMessageThatDidntGo() {
        let r = Rig()
        r.sync.apply(.sending(slot: "a", clientId: "m-1", text: "hi", at: 1))
        r.sync.apply(.sendFailed(slot: "a", clientId: "m-1", error: "No"))
        r.sync.apply(.forget(slot: "a"))
        r.frame()
        #expect(user(r.items().first)?.text == "hi")
        #expect(user(r.items().first)?.failed == "No")
    }

    @Test func aChatWhosePagesStoppedPartWayIsAskedForFromTheStart() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        r.sync.follow("a")
        await settle()
        // The first of several pages: it carries the chat's latest number, and the rest are still to come.
        r.sync.onPushed(.reset(.init(done: false, events: [.userText(.init(at: 1, sentBy: "desktop", text: "first"))], hidden: 0, page: 0, seq: 900, slot: "a")))
        r.frame()
        let again = FakeSession(epoch: 7)
        r.sync.onSession(again)
        await settle()
        #expect(again.asked.contains(subscribe("a", after: 0, epoch: 7)))
    }

    @Test func afterTheMacRestartedItFollowsFromTheStart() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        r.sync.follow("a")
        r.sync.onPushed(delta(40, "hi"))
        r.frame()
        let after = FakeSession(epoch: 8)
        r.sync.onSession(after)
        await settle()
        #expect(after.asked.contains(subscribe("a", after: 0, epoch: 8)))
    }

    @Test func showsASentMessageAtOnceSendsItWithItsIdAndSaysWhyWhenItDidntGo() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, fail: ["send": "That chat isn't open on your Mac."])
        r.sync.onSession(s)
        await r.sync.send("a", "ship it")
        #expect(s.asked.contains(send("a", "ship it")))
        r.frame()
        #expect(user(r.items().first)?.text == "ship it")
        #expect(user(r.items().first)?.failed == "That chat isn't open on your Mac.")
    }

    @Test func sendsPhotosOnlyToAMacThatTakesThemAndShowsThemAtOnce() async {
        let r = Rig()
        let takes = FakeSession(epoch: 7, features: ["images"])
        takes.gated = ["send"]
        r.sync.onSession(takes)
        Task { await r.sync.send("a", "what is this?", images: [photo(1), photo(2)]) }
        await settle()
        #expect(takes.asked.contains(send("a", "what is this?", images: [.init(data: "DATA1", mediaType: "image/jpeg"), .init(data: "DATA2", mediaType: "image/jpeg")])))
        r.frame()
        let shown = user(r.items().first)
        #expect(shown?.images == 2 && shown?.thumbs == ["file:///p1.jpg", "file:///p2.jpg"] && shown?.sending == true)
        takes.letGo()
        takes.gated = []
        // A message with none says nothing of them, so an older Mac reads it as it always did.
        await r.sync.send("a", "no photos")
        #expect(takes.asked.last == send("a", "no photos"))
    }

    @Test func givesASendWithPhotosLongToBeAnsweredAndWordsTheUsualWait() async {
        let r = Rig()
        let takes = FakeSession(epoch: 7, features: ["images"])
        r.sync.onSession(takes)
        await r.sync.send("a", "words")
        await r.sync.send("a", "look", images: [photo(1)])
        let waits = zip(takes.asked, takes.waits).filter { $0.0.op == "send" }.map(\.1)
        #expect(waits == [nil, Session.uploadWait])
        #expect(Session.uploadWait > Session.answerWait * 4)
    }

    @Test func doesntSendPhotosToAMacThatCantTakeThem() async {
        let r = Rig()
        let old = FakeSession(epoch: 7)
        r.sync.onSession(old)
        await r.sync.send("a", "what is this?", images: [photo(1)])
        #expect(old.ops("send").isEmpty)
        r.frame()
        #expect(user(r.items().first)?.failed?.contains("can't take photos") == true)
    }

    @Test func tellsItsCardControllerAsAMessageGoesToAMacThatKeepsCards() async {
        let r = Rig()
        var told: [String] = []
        r.sync.onSending = { id, slot, project in told.append("sending \(id) \(slot) \(project ?? "null")") }
        r.sync.onSent = { told.append("sent \($0)") }
        r.sync.onFailed = { told.append("failed \($0)") }
        r.sync.onPushed(.chats(.init(chats: [chat("a", project: "lantern")])))
        r.frame()
        // A Mac that doesn't keep cards: nothing to start.
        r.sync.onSession(FakeSession(epoch: 7))
        await r.sync.send("a", "hi")
        #expect(told.isEmpty)
        // One that does: told as the message goes (before the Mac answers), then that it was taken.
        let keeps = FakeSession(epoch: 7, features: ["liveactivity"])
        keeps.gated = ["send"]
        r.sync.onSession(keeps)
        let sending = Task { await r.sync.send("a", "hi") }
        await settle()
        #expect(told == ["sending m-1 a lantern"])
        keeps.letGo()
        await sending.value
        #expect(told == ["sending m-1 a lantern", "sent m-1"])
        keeps.gated = []
        await r.sync.send("unlisted", "hi")
        #expect(told.dropLast().last == "sending m-1 unlisted null")
        // A message the Mac didn't take: the card started for it is given back.
        told = []
        r.sync.onSession(FakeSession(epoch: 7, fail: ["send": "That chat isn't open on your Mac."], features: ["liveactivity"]))
        await r.sync.send("a", "hi")
        #expect(told == ["sending m-1 a lantern", "failed m-1"])
        // A message that never went (photos to a Mac that can't take them) starts no card.
        told = []
        r.sync.onSession(FakeSession(epoch: 7, features: ["liveactivity"]))
        await r.sync.send("a", "look", images: [photo(1)])
        #expect(told.isEmpty)
    }

    @Test func saysWhatCardItShowsOnlyToAMacThatKeepsThemAndClearsIt() async throws {
        let r = Rig()
        let card = RemoteLiveCard(project: "p", since: 1, slot: "a", token: String(repeating: "ab", count: 32))
        let old = FakeSession(epoch: 7)
        r.sync.onSession(old)
        try await r.sync.liveActivity(card: card)
        #expect(old.ops("live_activity").isEmpty)
        let keeps = FakeSession(epoch: 7, features: ["liveactivity"])
        r.sync.onSession(keeps)
        try await r.sync.liveActivity(card: card)
        try await r.sync.liveActivity(card: nil)
        #expect(keeps.ops("live_activity") == [.liveActivity(.init(card: card)), .liveActivity(.init())])
    }

    @Test func saysWhenAConnectionCameUp() {
        let r = Rig()
        var up = 0
        r.sync.onConnected = { up += 1 }
        r.sync.onSession(FakeSession(epoch: 7))
        r.sync.onSession(FakeSession(epoch: 7))
        #expect(up == 2)
    }

    @Test func refreshesWhatWaitsWhenTheChatListMovesOnAndAfterAnswering() async throws {
        let r = Rig()
        let waiting = [Waiting(at: 1, input: .object([:]), requestId: "p1", slot: "a", toolName: "Bash")]
        let s = FakeSession(epoch: 7, answers: ["list_waiting": json(#"[{"slot":"a","chat_title":null,"request_id":"p1","tool_name":"Bash","input":{},"at":1}]"#)])
        r.sync.onSession(s)
        await settle()
        r.frame()
        #expect(r.state.waiting == waiting)
        let before = s.ops("list_waiting").count
        r.sync.onPushed(.chats(.init(chats: [chat("a", status: .needsYou)])))
        try await r.sync.answer("a", requestId: "p1", allow: true, answers: [("Which?", "Dark")])
        await settle()
        #expect(s.asked.contains(.answer(.init(allow: true, answers: ["Which?": "Dark"], message: nil, requestId: "p1", slot: "a"))))
        #expect(s.ops("list_waiting").count == before + 2)
    }

    /// One approval answered and the next asked between two lists: the status reads the same, and the new one still shows.
    @Test func asksWhatWaitsOnEveryListWhileAChatNeedsTheUser() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["list_waiting": .array([])])
        r.sync.onSession(s)
        r.sync.onPushed(.chats(.init(chats: [chat("a", status: .needsYou)])))
        r.frame()
        await settle()
        let before = s.ops("list_waiting").count
        r.sync.onPushed(.chats(.init(chats: [chat("a", status: .needsYou)])))
        await settle()
        #expect(s.ops("list_waiting").count == before + 1)
    }

    @Test func knowsWhatWaitsOnceTheMacHasAnsweredAndStillWhenItCouldntAnswer() async {
        let answered = Rig()
        answered.sync.onSession(FakeSession(epoch: 7, answers: ["list_waiting": .array([])]))
        await settle()
        answered.frame()
        #expect(answered.state.waitingLoaded)

        let failed = Rig()
        failed.sync.onSession(FakeSession(epoch: 7, fail: ["list_waiting": "The Mac is busy."]))
        await settle()
        failed.frame()
        #expect(failed.state.waitingLoaded)
        #expect(failed.state.waiting.isEmpty)
    }

    @Test func doesNotClaimToKnowItWhileThereIsNoConnectionToAsk() async {
        let r = Rig()
        await r.sync.refreshWaiting()
        r.frame()
        #expect(!r.state.waitingLoaded)
    }

    @Test func keepsWhatAQuestionWasAnsweredWithJoinedForAMultiSelect() async throws {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        await settle()
        r.sync.onPushed(.event(.init(event: question, seq: 1, slot: "a")))
        r.frame()
        try await r.sync.answer("a", requestId: "q1", allow: true, answers: [("Which channel?", "Stable"), ("Which tests?", "Unit, Integration")])
        r.frame()
        #expect(prompt(r.items().first)?.answer == "Stable, Unit, Integration")
    }

    @Test func doesntKeepAnAnswerTheMacRefused() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7, fail: ["answer": "That was answered already."]))
        await settle()
        r.sync.onPushed(.event(.init(event: question, seq: 1, slot: "a")))
        r.frame()
        await #expect(throws: LinkError.mac("That was answered already.")) {
            try await r.sync.answer("a", requestId: "q1", allow: true, answers: [("Which?", "Dark")])
        }
        r.frame()
        #expect(prompt(r.items().first)?.answer == nil)
    }

    @Test func doesntCallADeclinedQuestionAnsweredWithAnything() async throws {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7))
        await settle()
        r.sync.onPushed(.event(.init(event: question, seq: 1, slot: "a")))
        r.frame()
        try await r.sync.answer("a", requestId: "q1", allow: false, answers: [("Which?", "Dark")])
        r.frame()
        #expect(prompt(r.items().first)?.answer == nil)
    }

    @Test func loadsEarlierTurnsWhenThereAreSomeAndSaysSoWhenNotConnected() async throws {
        let r = Rig()
        await #expect(throws: LinkError.linkLost("Not connected to your Mac.")) { try await r.sync.wake("a") }
        let s = FakeSession(epoch: 7, answers: ["earlier": json(#"{"events":[{"kind":"user_text","text":"first","at":1,"sent_by":null}],"hidden":0}"#)])
        r.sync.onSession(s)
        r.sync.onPushed(.reset(.init(done: true, events: [], hidden: 2, page: 0, seq: 3, slot: "a")))
        r.frame()
        try await r.sync.loadEarlier("a")
        r.frame()
        #expect(s.asked.contains(.earlier(.init(hidden: 2, slot: "a"))))
        #expect(r.items().first?.text == "first")
        #expect(r.state.views["a"]?.hidden == 0)
    }
}

@MainActor
@Suite("What Claude suggests")
struct SuggestTests {
    let suggestions = json(#"{"items":[{"id":"s1","title":"Write the notes","why":"It is cut.","message":"Write the release notes.","target":{"kind":"continue","slot":"a"}}],"generated_at":1}"#)

    final class Clock {
        var now = 1000
    }

    private func connected(_ clock: Clock, answers: [String: JSONValue] = [:], fail: [String: String] = [:], features: [String] = []) async -> (Sync, FakeSession) {
        let sync = Sync(schedule: { $0() }, now: { clock.now })
        let s = FakeSession(epoch: 7, answers: answers, fail: fail, features: features)
        sync.onSession(s)
        await settle()
        return (sync, s)
    }

    @Test func isAskedOnceAndKeptForAFewMinutesAndARefreshAsksAgain() async throws {
        let clock = Clock()
        let (sync, s) = await connected(clock, answers: ["suggest": suggestions])
        #expect(try await sync.suggest().items.first?.id == "s1")
        _ = try await sync.suggest()
        #expect(s.ops("suggest") == [.suggest(.init(refresh: false))])
        clock.now += Sync.suggestionsKeptMs - 1
        _ = try await sync.suggest()
        #expect(s.ops("suggest").count == 1)
        clock.now += 1
        _ = try await sync.suggest()
        #expect(s.ops("suggest").count == 2)
        _ = try await sync.suggest(refresh: true)
        #expect(s.ops("suggest")[2] == .suggest(.init(refresh: true)))
    }

    @Test func saysWhyWhenTheMacCouldntMakeThemAndDoesntKeepThat() async {
        let (sync, s) = await connected(Clock(), fail: ["suggest": "Claude didn't answer in time."])
        await #expect(throws: LinkError.mac("Claude didn't answer in time.")) { try await sync.suggest() }
        await #expect(throws: LinkError.mac("Claude didn't answer in time.")) { try await sync.suggest() }
        #expect(s.ops("suggest").count == 2)
    }

    @Test(arguments: [JSONValue.null, json("{}"), json(#"{"items":"none"}"#), .string("text")])
    func doesntTakeOrKeepAnAnswerThatIsntSuggestions(bad: JSONValue) async {
        let (sync, s) = await connected(Clock(), answers: ["suggest": bad])
        await #expect(throws: SyncError("Claude's suggestions didn't come through.")) { try await sync.suggest() }
        await #expect(throws: SyncError("Claude's suggestions didn't come through.")) { try await sync.suggest() }
        #expect(s.ops("suggest").count == 2)
    }

    @Test func cantBeAskedWhileNotConnected() async {
        let sync = Sync(schedule: { $0() })
        await #expect(throws: LinkError.linkLost("Not connected to your Mac.")) { try await sync.suggest() }
    }

    @Test func cruiseAsksTheMacEveryTimeAndSaysWhetherItWasARefresh() async throws {
        let drafts = json(#"{"items":[{"id":"c1","title":"Re-run","why":"It failed.","message":"Re-run the tests.","target":{"kind":"continue","slot":"a"}}],"generated_at":1}"#)
        let (sync, s) = await connected(Clock(), answers: ["cruise": drafts], features: ["cruise"])
        #expect(try await sync.cruise("a").items.first?.id == "c1")
        _ = try await sync.cruise("a")
        _ = try await sync.cruise("a", refresh: true)
        _ = try await sync.cruise("b")
        #expect(s.ops("cruise") == [
            .cruise(.init(refresh: false, slot: "a")),
            .cruise(.init(refresh: false, slot: "a")),
            .cruise(.init(refresh: true, slot: "a")),
            .cruise(.init(refresh: false, slot: "b")),
        ])
    }

    @Test func cruiseDoesntTakeAnAnswerThatIsntDrafts() async {
        let (sync, _) = await connected(Clock(), answers: ["cruise": json(#"{"items":"none"}"#)], features: ["cruise"])
        await #expect(throws: SyncError("Claude's next step didn't come through.")) { try await sync.cruise("a") }
    }
}

@MainActor
@Suite("A chat's artifacts")
struct ArtifactRequestTests {
    @Test func listsWhatTheMacSentCheckedAndNewestFirst() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["artifacts": json(#"[{"name":"a.md","kind":"markdown","modified":1,"size":2},{"name":"../x.md","kind":"markdown","modified":9,"size":1},{"name":"m/b.html","kind":"html","modified":5,"size":3}]"#)], features: ["artifacts"])
        r.sync.onSession(s)
        #expect(try await r.sync.artifacts("a").map(\.name) == ["m/b.html", "a.md"])
        #expect(s.asked.contains(.artifacts(.init(slot: "a"))))
    }

    @Test func readsOneByItsName() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["artifact_read": .string("# Notes")], features: ["artifacts"])
        r.sync.onSession(s)
        #expect(try await r.sync.artifactRead("a", "notes.md") == "# Notes")
        #expect(s.asked.contains(.artifactRead(.init(name: "notes.md", slot: "a"))))
    }

    @Test func saysSoWhenWhatCameIsntText() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 1, answers: ["artifact_read": .null], features: ["artifacts"]))
        await #expect(throws: SyncError("That artifact didn't come through.")) { try await r.sync.artifactRead("a", "notes.md") }
    }

    @Test func aMacWithoutArtifactsIsNeverAsked() async {
        let r = Rig()
        let s = FakeSession(epoch: 1)
        r.sync.onSession(s)
        #expect(!r.sync.has("artifacts"))
        await #expect(throws: (any Error).self) { try await r.sync.artifacts("a") }
        #expect(!s.asked.contains(.artifacts(.init(slot: "a"))))
    }
}

@MainActor
@Suite("What a phone may choose for a chat")
struct ControlsTests {
    @Test func asksAMacThatHasControlsAndKeepsOnlyWhatItMakesSenseOf() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":true,"presets":[{"id":"a","name":"A","summary":"x"},{"id":5,"name":"bad"},{"id":"b","name":"B"}]}"#)], features: ["controls"])
        r.sync.onSession(s)
        #expect(r.sync.hasControls)
        // (A Mac that says nothing of providers is only Claude Code: none.)
        #expect(try await r.sync.controls() == Controls(allowAuto: true, models: [], presets: [.init(id: "a", name: "A", summary: "x"), .init(id: "b", name: "B", summary: "")], providers: []))
        #expect(s.asked.contains(.controls))
    }

    @Test func keepsTheProvidersThatAreWellFormedAndNothingElse() async throws {
        let r = Rig()
        let listed = #"[{"id":"claude","name":"Claude","auto":true,"presets":true},{"id":"gateway:ollama","name":"Ollama","auto":false,"presets":false},{"id":"","name":"No id","auto":true,"presets":true},{"id":"x","name":"","auto":true,"presets":true},{"id":7,"name":"Number","auto":true,"presets":true},null,{"id":"odd","name":"Odd","auto":"yes","presets":1}]"#
        r.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":false,"presets":[],"providers":"# + listed + "}")], features: ["controls"]))
        // What isn't exactly true counts as not having it: a phone never offers more than the Mac said.
        #expect(try await r.sync.controls()?.providers == [
            .init(auto: true, id: "claude", name: "Claude", presets: true),
            .init(auto: false, id: "gateway:ollama", name: "Ollama", presets: false),
            .init(auto: false, id: "odd", name: "Odd", presets: false),
        ])
    }

    @Test func readsAProvidersFieldThatIsntAListAsNone() async throws {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":true,"presets":[],"providers":"claude"}"#)], features: ["controls"]))
        #expect(try await r.sync.controls() == Controls(allowAuto: true, models: [], presets: [], providers: []))
    }

    @Test func keepsEachProvidersModelsThatAreWellFormed() async throws {
        let r = Rig()
        let models = #"[{"provider":"claude","models":[{"value":"opus","name":"Opus 5.5","effort_levels":["low",3,"max"]},{"value":"","name":"x","effort_levels":[]},{"value":"haiku","effort_levels":"high"},null]},{"provider":"","models":[]},{"provider":"codex","models":"gpt"},null]"#
        r.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":true,"presets":[],"models":"# + models + "}")], features: ["controls"]))
        #expect(try await r.sync.controls()?.models == [.init(models: [.init(effortLevels: ["low", "max"], name: "Opus 5.5", value: "opus"), .init(effortLevels: [], name: "haiku", value: "haiku")], provider: "claude")])
    }

    @Test func keepsTheAccountsThatAreWellFormedEachOnceAndLeavesTheFieldOutWhenNone() async throws {
        let r = Rig()
        let accounts = #"[{"id":"work","name":"Work"},{"id":"work","name":"Again"},{"id":"","name":"No id"},{"id":"x","name":""},{"id":4,"name":"Number"},null]"#
        r.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":true,"presets":[],"accounts":"# + accounts + "}")], features: ["controls"]))
        #expect(try await r.sync.controls()?.accounts == [.init(id: "work", name: "Work")])
        let none = Rig()
        none.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":true,"presets":[],"accounts":"work"}"#)], features: ["controls"]))
        #expect(try await none.sync.controls()?.accounts == nil)
    }

    @Test func sendsANewChatsAccountAndMovesAChatBetweenAccountsOnlyToAMacThatListsThem() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["controls", "accounts"])
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "p", text: "hi", choice: .init(account: "work"))
        r.sync.startChat(id: "start-2", project: "/p", projectName: "p", text: "hi")
        await settle()
        try await r.sync.setAccount("a", "work")
        try await r.sync.setAccount("a", nil)
        #expect(s.asked.filter { $0.op != "list_waiting" && $0.op != "send" } == [
            .newChat(.init(account: "work", project: "/p", text: "hi")),
            // No account chosen: the field isn't there at all.
            .newChat(.init(project: "/p", text: "hi")),
            .setAccount(.init(account: "work", slot: "a")),
            .setAccount(.init(account: nil, slot: "a")),
        ])
        // An older Mac ends the connection at a request it doesn't know: nothing is sent.
        let old = Rig()
        let oldSession = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["controls"])
        old.sync.onSession(oldSession)
        old.sync.startChat(id: "start-1", project: "/p", projectName: "p", text: "hi", choice: .init(account: "work"))
        await settle()
        old.sync.flush()
        #expect(old.state.starts.first?.problem?.contains("Update Lantern") == true)
        await #expect(throws: SyncError.self) { try await old.sync.setAccount("a", "work") }
        #expect(!oldSession.asked.contains { $0.op == "set_account" || $0.op == "new_chat" })
    }

    /// What a sleeping chat runs on can only be read and changed once its agent is up, which the Mac's taking the wake isn't.
    @Test func wakingAChatWaitsUntilTheMacListsItAsAwake() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1)
        r.sync.onSession(s)
        r.sync.onPushed(.chats(.init(chats: [chat("a", status: .asleep)])))
        #expect(try await r.sync.wakeUp("a", wait: .milliseconds(150)) == false)
        let woken = Task { try await r.sync.wakeUp("a", wait: .seconds(10)) }
        await settle()
        r.sync.onPushed(.chats(.init(chats: [chat("a")])))
        #expect(try await woken.value)
        #expect(s.ops("wake").count == 2)
        // One that is awake is left alone.
        #expect(try await r.sync.wakeUp("a", wait: .zero))
        #expect(s.ops("wake").count == 2)
    }

    @Test func neverAsksAMacThatCantSay() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1)
        r.sync.onSession(s)
        #expect(!r.sync.hasControls)
        #expect(try await r.sync.controls() == nil)
        #expect(s.ops("controls").isEmpty)
    }

    @Test func refusesAnAnswerThatIsntWhatItAskedFor() async {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 1, answers: ["controls": json(#"{"allow_auto":"yes","presets":[]}"#)], features: ["controls"]))
        await #expect(throws: SyncError("What you can choose didn't come through.")) { try await r.sync.controls() }
    }

    @Test func sendsTheModeOrPresetItIsAskedToSwitchToAndANewChatsChoice() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["controls"])
        r.sync.onSession(s)
        try await r.sync.setPermissions("a", .auto)
        try await r.sync.setPreset("a", "max")
        r.sync.startChat(id: "start-1", project: "/p", projectName: "p", text: "hi", choice: .init(permissions: .auto, preset: "max"))
        r.sync.startChat(id: "start-2", project: "/p", projectName: "p", text: "hi")
        r.sync.startChat(id: "start-3", project: "/p", projectName: "p", text: "hi", choice: .init(permissions: .ask, provider: "gateway:ollama"))
        await settle()
        #expect(s.asked.filter { $0.op != "list_waiting" && $0.op != "send" } == [
            .setPermissions(.init(permissions: .auto, slot: "a")),
            .setPreset(.init(preset: "max", slot: "a")),
            .newChat(.init(permissions: .auto, preset: "max", project: "/p", text: "hi")),
            .newChat(.init(project: "/p", text: "hi")),
            .newChat(.init(permissions: .ask, project: "/p", provider: "gateway:ollama", text: "hi")),
        ])
    }
}

@MainActor
@Suite("A chat started from the phone")
struct StartTests {
    let pic = PickedImage(id: "p1", uri: "file:///a.jpg", data: "/9j/", mediaType: "image/jpeg", width: 10, height: 10)
    let jpeg = RemoteImage(data: "/9j/", mediaType: "image/jpeg")

    @Test func isAskedByItsIdWithNoMessageThenItsFirstMessageGoesIntoTheChatWithItsPhotos() async {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["newchatstart", "images"])
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "Fix the footer", images: [pic])
        r.sync.flush()
        // It shows at once, starting, before the Mac has answered.
        let start = r.state.starts.first
        #expect(r.state.starts.count == 1 && start?.id == "start-1" && start?.slot == nil && start?.problem == nil && start?.text == "Fix the footer" && start?.thumbs == ["file:///a.jpg"])
        await settle()
        r.sync.flush()
        #expect(s.asked.filter { $0.op == "new_chat" || $0.op == "send" } == [
            .newChat(.init(project: "/p", startId: "start-1", text: "")),
            send("s9", "Fix the footer", images: [jpeg]),
        ])
        #expect(zip(s.asked, s.waits).filter { $0.0.op == "new_chat" || $0.0.op == "send" }.map(\.1) == [Sync.newChatWait, Sync.firstSendWait])
        // Made: it is that chat now, its message in it as any message is.
        #expect(r.state.starts.first?.slot == "s9")
        let first = user(r.items("s9").first)
        #expect(r.items("s9").count == 1 && first?.id == "local-m-1" && first?.text == "Fix the footer" && first?.thumbs == ["file:///a.jpg"])
        // Once the Mac lists the chat, the chat's own row takes the start's place.
        r.sync.apply(.pushed(.chats(.init(chats: [chat("s9", project: "web", lastSeq: 0)]))))
        r.sync.flush()
        #expect(r.state.starts.isEmpty)
    }

    @Test func isntLostWhenTheMacDoesntMakeItAndTryAgainAsksByTheSameId() async {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], fail: ["new_chat": "Not connected to your Mac."], features: ["newchatstart"])
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "hi")
        await settle()
        r.sync.flush()
        #expect(r.state.starts.first?.slot == nil && r.state.starts.first?.problem == "Not connected to your Mac.")
        s.fail = [:]
        r.sync.retryStart("start-1")
        r.sync.flush()
        #expect(r.state.starts.first?.problem == nil)
        await settle()
        r.sync.flush()
        let starts = s.ops("new_chat")
        #expect(starts.count == 2)
        #expect(starts.allSatisfy { if case let .newChat(n) = $0 { n.startId == "start-1" } else { false } })
        #expect(r.state.starts.first?.slot == "s9")
        #expect(s.ops("send") == [send("s9", "hi")])
    }

    @Test func sendsWhatWasWrittenOnItsPageAfterTheFirstMessageInOrder() async {
        var n = 0
        let sync = Sync(schedule: { _ in }, now: { 100 }, newId: { n += 1
            return "m-\(n)" })
        let s = FakeSession(epoch: 1, features: ["newchatstart"])
        s.gated = ["send"]
        var made: CheckedContinuation<JSONValue?, any Error>?
        s.newChat = { try await withCheckedThrowingContinuation { made = $0 } }
        sync.onSession(s)
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        sync.queueStart("start-1", "two")
        sync.flush()
        #expect(sync.state.starts.first?.queued == ["two"])
        await settle()
        made?.resume(returning: json(#"{"slot":"s9"}"#))
        await settle()
        sync.flush()
        let texts = { sync.state.views["s9"]?.items.map(\.text) ?? [] }
        // Both show in the chat, in order; only the first has gone to the Mac.
        #expect(texts() == ["one", "two"])
        Task { await sync.send("s9", "three") }
        await settle()
        sync.flush()
        #expect(s.sentTexts == ["one"])
        #expect(texts() == ["one", "two", "three"])
        s.letGo()
        await settle()
        #expect(s.sentTexts == ["one", "two"])
        s.letGo()
        await settle()
        #expect(s.sentTexts == ["one", "two", "three"])
        s.letGo()
    }

    @Test func holdsBackWhatWasWrittenAfterAFirstMessageThatDidntGo() async {
        var n = 0
        let sync = Sync(schedule: { _ in }, now: { 100 }, newId: { n += 1
            return "m-\(n)" })
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], fail: ["send": "The chat's agent didn't start on your Mac."], features: ["newchatstart"])
        sync.onSession(s)
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        sync.queueStart("start-1", "two")
        await settle()
        sync.flush()
        #expect(s.sentTexts == ["one"])
        let items = (sync.state.views["s9"]?.items ?? []).map(user)
        #expect(items.map { $0?.text } == ["one", "two"])
        #expect(items.map { $0?.failed } == ["The chat's agent didn't start on your Mac.", "Not sent: the message before it didn't go."])
    }

    @Test func saysInTheChatWhenItsFirstMessageDidntGoAndTryAgainSendsItUnderTheSameId() async {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], fail: ["send": "The chat's agent didn't start on your Mac."], features: ["newchatstart", "images"])
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "look", images: [pic])
        await settle()
        r.sync.flush()
        #expect(user(r.items("s9").first)?.id == "local-m-1")
        #expect(user(r.items("s9").first)?.failed == "The chat's agent didn't start on your Mac.")
        s.fail = [:]
        await r.sync.retry("s9", itemId: "local-m-1")
        let sends = s.ops("send")
        #expect(sends.count == 2)
        #expect(sends.last == send("s9", "look", images: [jpeg]))
    }

    @Test func goesOnByItselfOverTheNextConnectionWhenItsAskWasLostWithTheLink() async {
        let r = Rig()
        let first = FakeSession(epoch: 1, features: ["newchatstart"])
        first.fail = ["new_chat": LinkError.linkLost("The connection to your Mac closed.")]
        r.sync.onSession(first)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "hi")
        await settle()
        r.sync.flush()
        #expect(r.state.starts.first?.slot == nil && r.state.starts.first?.problem == "The connection to your Mac closed.")
        // Back: nothing to tap. The Mac made it (or is making it) for that id, and answers with that chat.
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["newchatstart"])
        r.sync.onSession(s)
        await settle()
        r.sync.flush()
        #expect(s.ops("new_chat") == [.newChat(.init(project: "/p", startId: "start-1", text: ""))])
        #expect(r.state.starts.first?.slot == "s9")
        #expect(s.ops("send") == [send("s9", "hi")])
    }

    @Test func sendsAgainByItselfAFirstMessageLostWithTheLinkOnceAMacThatKeepsALineIsBack() async {
        var n = 0
        let sync = Sync(schedule: { _ in }, now: { 100 }, newId: { n += 1
            return "m-\(n)" })
        let first = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["newchatstart", "sendline"])
        first.fail = ["send": LinkError.linkLost("The connection to your Mac closed.")]
        sync.onSession(first)
        sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        sync.queueStart("start-1", "two")
        await settle()
        sync.flush()
        // Said for what it is, not as a failure to deal with: they wait for the Mac.
        #expect((sync.state.views["s9"]?.items ?? []).map { user($0)?.held } == [true, true])
        let s = FakeSession(epoch: 1, features: ["newchatstart", "sendline"])
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: [chat("s9", project: "web")])))
        await settle()
        sync.flush()
        // Under their own ids, in order: the Mac sent each once, whatever became of the link.
        #expect(s.ops("send") == [send("s9", "one", "m-1"), send("s9", "two", "m-2")])
        #expect((sync.state.views["s9"]?.items ?? []).allSatisfy { user($0)?.failed == nil })
    }

    @Test func leavesAMessageLostWithTheLinkToAnOlderMacForTryAgain() async {
        let r = Rig()
        let first = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["newchatstart"])
        first.fail = ["send": LinkError.linkLost("The connection to your Mac closed.")]
        r.sync.onSession(first)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        await settle()
        r.sync.flush()
        #expect(user(r.items("s9").first)?.failed == "The connection to your Mac closed.")
        let s = FakeSession(epoch: 1, features: ["newchatstart"])
        r.sync.onSession(s)
        await settle()
        #expect(s.ops("send").isEmpty)
    }

    @Test func letsAStartGoAndOneTheMacThenRefusesSaysNothing() async {
        let r = Rig()
        let s = FakeSession(epoch: 1, features: ["newchatstart"])
        var refuse: CheckedContinuation<JSONValue?, any Error>?
        s.newChat = { try await withCheckedThrowingContinuation { refuse = $0 } }
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "one")
        r.sync.queueStart("start-1", "two")
        #expect(r.sync.startText("start-1") == "one\n\ntwo")
        r.sync.dropStart("start-1")
        await settle()
        refuse?.resume(throwing: SyncError("nope"))
        await settle()
        r.sync.flush()
        #expect(r.state.starts.isEmpty)
    }

    @Test func sendsAnOlderMacTheMessageWithTheChatAndShowsItGoingUntilTheMacTellsOfIt() async {
        let r = Rig()
        let s = FakeSession(epoch: 1, answers: ["new_chat": json(#"{"slot":"s9"}"#)], features: ["newchatimages"])
        r.sync.onSession(s)
        r.sync.startChat(id: "start-1", project: "/p", projectName: "web", text: "hi", images: [pic])
        await settle()
        r.sync.flush()
        #expect(s.ops("new_chat") == [.newChat(.init(images: [jpeg], project: "/p", text: "hi"))])
        #expect(zip(s.asked, s.waits).first { $0.0.op == "new_chat" }?.1 == Session.uploadWait)
        #expect(s.ops("send").isEmpty)
        let shown = user(r.items("s9").first)
        #expect(r.items("s9").count == 1 && shown?.text == "hi" && shown?.sending == true && shown?.opening == true)
    }
}

@MainActor
@Suite("Messages written while the Mac was out of reach")
struct HeldTests {
    private func held(_ sync: Sync) -> UserItem? {
        sync.state.views["a"]?.items.compactMap(user).first
    }

    /// A connection as the Mac makes one: welcome, then its chat list first.
    private func connect(_ sync: Sync, _ epoch: Int, project: String? = "web") async -> FakeSession {
        let s = FakeSession(epoch: epoch)
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: [chat("a", project: project)])))
        await settle()
        return s
    }

    @Test func goInTheOrderWrittenOnceTheSameMacRunIsBackAndAreKeptUntilThen() async {
        let store = MemoryOutbox()
        var n = 0
        let sync = Sync(schedule: { $0() }, now: { n += 1
            return n }, newId: { "m-\(n)" }, outbox: store)
        await sync.restoreHeld()
        _ = await connect(sync, 7)
        sync.hold("a", "first")
        sync.hold("a", "second")
        await settle()
        #expect(store.kept.held.map(\.text) == ["first", "second"])
        #expect(store.kept.held.map(\.epoch) == [7, 7])
        #expect(store.kept.held.map(\.project) == ["web", "web"])
        #expect(held(sync)?.held == true)
        let back = await connect(sync, 7)
        #expect(back.sentTexts == ["first", "second"])
        #expect(store.kept.held.isEmpty)
    }

    @Test func arentSentWhenTheMacCameBackAsAnotherRun() async {
        let store = MemoryOutbox()
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { "m-1" }, outbox: store, settleWait: .zero)
        await sync.restoreHeld()
        _ = await connect(sync, 7)
        sync.hold("a", "for project A")
        let restarted = await connect(sync, 8)
        #expect(restarted.sentTexts.isEmpty)
        // Not sent to whatever has its old name: it leaves the chat for Not sent, kept until the user picks where it goes.
        #expect(held(sync) == nil)
        #expect(sync.notSent.map(\.text) == ["for project A"])
        #expect(store.kept.held.isEmpty && store.kept.notSent.map(\.text) == ["for project A"])
    }

    @Test func arentSentWhenTheirChatIsNowAnotherProjects() async {
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { "m-1" }, outbox: MemoryOutbox())
        await sync.restoreHeld()
        _ = await connect(sync, 7, project: nil)
        sync.hold("a", "for the empty chat")
        let back = await connect(sync, 7, project: "billing")
        #expect(back.sentTexts.isEmpty)
        #expect(held(sync) == nil && sync.notSent.map(\.text) == ["for the empty chat"])
    }

    @Test func writtenBeforeAnyConnectionAreForTheMacRunThePhoneLastSpokeTo() async {
        let store = MemoryOutbox([], epoch: 7)
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { "m-1" }, outbox: store)
        await sync.restoreHeld()
        sync.hold("a", "on the train")
        let back = await connect(sync, 7, project: nil)
        #expect(back.sentTexts == ["on the train"])
        _ = await connect(sync, 9)
        #expect(store.kept.epoch == 9)
    }

    @Test func showAgainWaitingAfterTheAppWasClosedAndGoToTheRunTheyWereWrittenFor() async {
        let store = MemoryOutbox([Held(slot: "a", text: "kept", clientId: "m-9", epoch: 7, at: 50, project: "web")])
        let sync = Sync(schedule: { $0() }, now: { 100 }, outbox: store)
        await sync.restoreHeld()
        #expect(held(sync)?.id == "local-m-9" && held(sync)?.text == "kept" && held(sync)?.held == true)
        let back = await connect(sync, 7)
        #expect(back.asked.contains(send("a", "kept", "m-9")))
    }

    @Test func arentLostWhenAConnectionComesBeforeTheyAreReadBackAndGoFirst() async {
        let store = MemoryOutbox([Held(slot: "a", text: "older", clientId: "m-9", epoch: 7, at: 50, project: "web")], epoch: 7)
        store.slow = true
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { "m-10" }, outbox: store)
        Task { await sync.restoreHeld() }
        await settle()
        let back = FakeSession(epoch: 7)
        sync.onSession(back)
        sync.onPushed(.chats(.init(chats: [chat("a", project: "web")])))
        sync.hold("a", "newer")
        await settle()
        // Nothing was written over what is kept while it was still being read.
        #expect(store.kept.held.map(\.text) == ["older"])
        store.read()
        await settle()
        #expect(back.sentTexts == ["older", "newer"])
        #expect(store.kept.held.isEmpty)
    }

    @Test func theKeychainOutboxReadsWhatTheReactNativeAppKept() async throws {
        let secrets = MemorySecrets()
        try? secrets.set(#"{"held":[{"slot":"a","text":"hi","clientId":"m-1","epoch":7,"at":5,"project":null},{"slot":"b","text":"old","clientId":"m-2","epoch":null,"at":6},{"bad":1}],"epoch":7}"#, for: "lantern.outbox")
        let box = KeychainOutbox(store: secrets)
        let kept = try await box.load()
        #expect(kept.epoch == 7)
        #expect(kept.held == [Held(slot: "a", text: "hi", clientId: "m-1", epoch: 7, at: 5, project: nil), Held(slot: "b", text: "old", clientId: "m-2", epoch: nil, at: 6, project: nil, projectKnown: false)])
        #expect(await box.save(kept))
        #expect(try await box.load() == kept)
    }
}

/// Every way a message the user sent could be lost on the way to the Mac: each is delivered once the Mac is back, or stays in its
/// chat saying why, with what can be done.
@MainActor
@Suite("A message the user sent is never lost")
struct NeverLostTests {
    private let closed = LinkError.linkLost("The connection to your Mac closed.")

    /// Read back what the phone kept first, as the app does at launch; with no wait for a restarted Mac to list its chats.
    private func sync(_ store: MemoryOutbox, ids: [String] = ["m-1", "m-2", "m-3", "m-4"]) async -> Sync {
        var left = ids
        let sync = Sync(schedule: { $0() }, now: { 100 }, newId: { left.isEmpty ? "m-x" : left.removeFirst() }, outbox: store,
                        settleWait: .zero)
        await sync.restoreHeld()
        return sync
    }

    /// A connection as the Mac makes one: welcome, then its chat list first.
    private func connect(_ sync: Sync, _ epoch: Int, _ chats: [RemoteChat], features: [String] = ["sendline"], fail: [String: any Error] = [:]) async -> FakeSession {
        let s = FakeSession(epoch: epoch, features: features)
        s.fail = fail
        sync.onSession(s)
        sync.onPushed(.chats(.init(chats: chats)))
        await settle()
        return s
    }

    private func mine(_ sync: Sync, _ slot: String = "a") -> [UserItem] {
        (sync.state.views[slot]?.items ?? []).compactMap(user)
    }

    /// Typed before the app has reached the Mac (it was just opened on the train): it waits, and goes once the Mac is there.
    @Test func writtenBeforeTheMacCouldBeReachedWaitsAndGoesOnceItIs() async {
        let store = MemoryOutbox([], epoch: 7)
        let sync = await sync(store)
        await sync.restoreHeld()
        await sync.send("a", "on the train")
        #expect(mine(sync).first?.held == true && mine(sync).first?.failed == nil)
        await settle()
        #expect(store.kept.held.map(\.text) == ["on the train"])
        let back = await connect(sync, 7, [chat("a")])
        #expect(back.ops("send") == [send("a", "on the train", "m-1")])
        #expect(mine(sync).first?.held == false && mine(sync).first?.failed == nil)
        #expect(store.kept.held.isEmpty)
    }

    /// Sent as the link dropped: no answer came, so it waits, kept on the phone, and goes again by the same id once the Mac is back,
    /// even if the app was closed meanwhile (the Mac takes it once).
    @Test func lostWithTheLinkIsKeptOnThePhoneAndGoesAgainAfterTheAppClosed() async {
        let store = MemoryOutbox()
        let first = await sync(store)
        _ = await connect(first, 7, [chat("a", session: "conv-1")], fail: ["send": closed])
        await first.send("a", "ship it")
        #expect(mine(first).first?.held == true && mine(first).first?.failed == nil)
        await settle()
        #expect(store.kept.held.map(\.clientId) == ["m-1"])
        // The app is closed, and opened again.
        let again = await sync(store, ids: ["m-9"])
        await again.restoreHeld()
        #expect(mine(again).first?.held == true && mine(again).first?.text == "ship it")
        let back = await connect(again, 7, [chat("a", session: "conv-1")])
        #expect(back.asked.filter { $0.op == "send" } == [send("a", "ship it", "m-1")])
        #expect(store.kept.held.isEmpty)
    }

    /// Still going when the app was closed (no answer yet): kept, and asked again by the same id.
    @Test func stillGoingWhenTheAppClosedGoesAgainByTheSameId() async {
        let store = MemoryOutbox()
        let first = await sync(store)
        let s = await connect(first, 7, [chat("a")])
        s.gated = ["send"]
        Task { await first.send("a", "deploy") }
        await settle()
        #expect(store.kept.held.map(\.clientId) == ["m-1"])
        let again = await sync(store, ids: ["m-9"])
        await again.restoreHeld()
        let back = await connect(again, 7, [chat("a")])
        #expect(back.ops("send") == [send("a", "deploy", "m-1")])
        s.letGo()
    }

    /// Lantern restarted (or updated) on the Mac while it waited: the chat came back under another name, with the same
    /// conversation. It goes to that chat, and shows there.
    @Test func thatWaitedGoesToItsChatAfterLanternRestartedFoundByItsConversation() async {
        let store = MemoryOutbox()
        let sync = await sync(store)
        _ = await connect(sync, 7, [chat("s3", project: "web", session: "conv-1"), chat("s4", project: "web")])
        sync.hold("s3", "for the release chat")
        sync.hold("s4", "for a chat that never answered")
        await settle()
        #expect(store.kept.held.map(\.session) == ["conv-1", nil])
        let restarted = await connect(sync, 8, [chat("s1", project: "web", session: "conv-1"), chat("s3", project: "web", session: "conv-2")])
        #expect(restarted.ops("send") == [send("s1", "for the release chat", "m-1")])
        #expect(mine(sync, "s1").map(\.text) == ["for the release chat"])
        #expect(!mine(sync, "s3").contains { $0.text == "for the release chat" })
        // One whose chat can't be told is not sent to whatever has its old name: it waits in Not sent for the user to pick.
        #expect(mine(sync, "s4").isEmpty)
        #expect(sync.notSent.map(\.text) == ["for a chat that never answered"])
        #expect(store.kept.held.isEmpty)
    }

    /// Written for a chat that hadn't answered anything yet: the Mac names its conversation later, and that is kept with it.
    @Test func learnsItsChatsConversationOnceTheMacNamesItAndFindsItAfterARestart() async {
        let store = MemoryOutbox()
        let sync = await sync(store)
        // The link drops whatever is sent on it, so it keeps waiting.
        _ = await connect(sync, 7, [chat("s2", project: "web")], fail: ["send": closed])
        sync.hold("s2", "and add tests")
        sync.onPushed(.chats(.init(chats: [chat("s2", project: "web", session: "conv-7")])))
        await settle()
        #expect(store.kept.held.first?.session == "conv-7")
        let restarted = await connect(sync, 8, [chat("s5", project: "web", session: "conv-7")])
        #expect(restarted.ops("send") == [send("s5", "and add tests", "m-1")])
    }

    /// Sent while what waited is still going: it goes after them, in the order written.
    @Test func sentWhileOthersWaitGoesAfterThem() async {
        let store = MemoryOutbox()
        let sync = await sync(store)
        _ = await connect(sync, 7, [chat("a")])
        sync.hold("a", "first")
        let back = FakeSession(epoch: 7, features: ["sendline"])
        back.gated = ["send"]
        sync.onSession(back)
        sync.onPushed(.chats(.init(chats: [chat("a")])))
        await settle()
        Task { await sync.send("a", "second") }
        await settle()
        #expect(back.sentTexts == ["first"])
        #expect(mine(sync).map(\.held) == [false, true])
        back.letGo()
        await settle()
        back.letGo()
        await settle()
        #expect(back.sentTexts == ["first", "second"])
        #expect(store.kept.held.isEmpty)
    }

    /// Photos are kept while the app runs only: one whose photos went with the app doesn't go without them, and says so.
    @Test func withPhotosTheAppDidntKeepSaysSoInsteadOfGoingWithout() async {
        let store = MemoryOutbox([Held(slot: "a", text: "what is this?", clientId: "m-5", epoch: 7, at: 50, project: nil, images: 2)], epoch: 7)
        let sync = await sync(store)
        await sync.restoreHeld()
        let back = await connect(sync, 7, [chat("a")], features: ["sendline", "images"])
        #expect(back.ops("send").isEmpty)
        // Under Not sent, kept past the app, saying why, where the user can copy it or send it to a chat without them.
        #expect(mine(sync).isEmpty)
        #expect(sync.notSent.map(\.why) == [Sync.photosLost])
        #expect(store.kept.held.isEmpty && store.kept.notSent.map(\.clientId) == ["m-5"])
    }

    /// A Mac that keeps no line can't tell a message sent twice: one that may have reached it isn't sent again by itself.
    @Test func thatMayHaveReachedAnOlderMacIsLeftForTryAgain() async {
        let store = MemoryOutbox([Held(slot: "a", text: "rm the cache", clientId: "m-5", epoch: 7, at: 50, project: nil, tried: true)], epoch: 7)
        let sync = await sync(store)
        await sync.restoreHeld()
        let back = await connect(sync, 7, [chat("a")], features: [])
        #expect(back.ops("send").isEmpty)
        #expect(mine(sync).isEmpty)
        #expect(sync.notSent.map(\.why) == [Sync.maybeSent])
    }

    /// A notification's Reply with no link waits like any message, and goes once the Mac is back.
    @Test func aRepliedNotificationWaitsForTheMacAndGoesOnceItIsBack() async throws {
        let store = MemoryOutbox([], epoch: 7)
        let sync = await sync(store)
        await sync.restoreHeld()
        #expect(try await sync.sendReply("a", "yes, merge it") == false)
        #expect(store.kept.held.map(\.text) == ["yes, merge it"])
        let back = await connect(sync, 7, [chat("a")])
        #expect(back.ops("send") == [send("a", "yes, merge it", "m-1")])
        // With a link, it goes; refused, it says why.
        #expect(try await sync.sendReply("a", "and tag it"))
        let refusing = await connect(sync, 7, [chat("a")], fail: ["send": LinkError.mac("That chat isn't open on your Mac.")])
        await #expect(throws: LinkError.mac("That chat isn't open on your Mac.")) { try await sync.sendReply("a", "hello?") }
        _ = refusing
        #expect(store.kept.held.isEmpty)
    }

    /// Not sent is kept on the phone (the app may close before the user gets to it), and each goes to the chat the user picks,
    /// under its own id, or is let go.
    @Test func notSentIsKeptUntilTheUserSendsItToAChatOrLetsItGo() async {
        let store = MemoryOutbox()
        let first = await sync(store)
        _ = await connect(first, 7, [chat("s3", project: "web"), chat("s4", project: "web")])
        first.hold("s3", "add the tests")
        first.hold("s4", "never mind")
        _ = await connect(first, 8, [chat("s1", project: "web", session: "conv-1")])
        await settle()
        #expect(store.kept.notSent.map(\.clientId) == ["m-1", "m-2"])
        let again = await sync(store, ids: ["m-9"])
        await again.restoreHeld()
        #expect(again.notSent.map(\.text) == ["add the tests", "never mind"])
        let back = await connect(again, 8, [chat("s1", project: "web", session: "conv-1")])
        await again.sendNotSent("m-1", to: "s1")
        // Under a new id: the Mac may already have taken the old one for the chat it was first written for.
        #expect(back.ops("send") == [send("s1", "add the tests", "m-9")])
        #expect(mine(again, "s1").first?.text == "add the tests")
        again.dismissNotSent("m-2")
        await settle()
        #expect(again.notSent.isEmpty && store.kept.notSent.isEmpty && store.kept.held.isEmpty)
    }

    /// The Keychain keeps what couldn't go too.
    @Test func theKeychainKeepsNotSent() async throws {
        let box = KeychainOutbox(store: MemorySecrets())
        let kept = Kept(held: [], epoch: 8, notSent: [Held(slot: "s4", text: "never mind", clientId: "m-2", epoch: 7, at: 5, project: "web")])
        #expect(await box.save(kept))
        #expect(try await box.load() == kept)
    }

    /// The Keychain keeps a long message whole: cut short, it would go cut short.
    @Test func theKeychainKeepsALongMessageWhole() async throws {
        let box = KeychainOutbox(store: MemorySecrets())
        let long = String(repeating: "word ", count: 3000)
        let kept = Kept(held: [Held(slot: "a", text: long, clientId: "m-1", epoch: 7, at: 5, project: "web", session: "conv-1", images: 1, tried: true)], epoch: 7)
        #expect(await box.save(kept))
        #expect(try await box.load() == kept)
    }
}

final class MemorySecrets: SecretStore {
    var values: [String: String] = [:]
    func get(_ key: String) throws -> String? { values[key] }
    func set(_ value: String, for key: String) throws { values[key] = value }
    func delete(_ key: String) throws { values[key] = nil }
}

struct LiveActivityRequestTests {
    @Test func saysWhetherTheMacHadEndedTheCardItWasToldOf() async throws {
        let r = Rig()
        let card = RemoteLiveCard(project: "Lantern", since: 1, slot: "", summary: true, token: "ab")
        let s = FakeSession(epoch: 1, answers: ["live_activity": json(#"{"ended":true}"#)], features: ["liveactivity"])
        r.sync.onSession(s)
        #expect(try await r.sync.liveActivity(card: card, startToken: "5a"))
        #expect(s.asked.contains(.liveActivity(.init(card: card, startToken: "5a"))))
        let older = FakeSession(epoch: 1, answers: ["live_activity": .null], features: ["liveactivity"])
        r.sync.onSession(older)
        #expect(try await r.sync.liveActivity(card: nil) == false)
    }

    @Test func aMacWithoutLiveActivitiesIsNeverAsked() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 1)
        r.sync.onSession(s)
        #expect(try await r.sync.liveActivity(card: nil) == false)
        #expect(s.asked.isEmpty)
    }
}

@MainActor
@Suite("Coordinators")
struct CoordinatorRequestTests {
    @Test func startsACoordinatorStartsOrDismissesASuggestedThreadAndResolvesAThread() async throws {
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["start_suggested_thread": .string("t9")], features: ["coordinator"])
        r.sync.onSession(s)
        await settle()
        #expect(r.sync.hasCoordinator)
        try await r.sync.startCoordinator("/Users/me/app")
        let started = try await r.sync.startSuggested("lead", "s1")
        try await r.sync.dismissSuggested("lead", "s2")
        try await r.sync.resolveThread("w1", resolved: true)
        try await r.sync.resolveThread("w1", resolved: false)
        #expect(started == "t9")
        #expect(s.ops("start_coordinator") == [.startCoordinator(.init(folder: "/Users/me/app"))])
        #expect(s.ops("start_suggested_thread") == [.startSuggestedThread(.init(id: "s1", slot: "lead"))])
        #expect(s.ops("dismiss_suggested_thread") == [.dismissSuggestedThread(.init(id: "s2", slot: "lead"))])
        #expect(s.ops("resolve_thread") == [.resolveThread(.init(resolved: true, slot: "w1")), .resolveThread(.init(resolved: false, slot: "w1"))])
    }

    private func listed(_ r: Rig, _ resolved: Bool) {
        var c = chat("w1")
        c.lead = "lead"
        c.resolved = resolved
        r.sync.onPushed(.chats(.init(chats: [chat("lead"), c])))
        r.sync.flush()
    }

    private func isResolved(_ r: Rig) -> Bool? { r.state.chats.first { $0.slot == "w1" }?.resolved }

    @Test func aThreadIsResolvedFromTheMacsYesAndPastAListThatWasOnItsWay() async throws {
        let r = Rig()
        r.sync.onSession(FakeSession(epoch: 7, features: ["coordinator"]))
        listed(r, false)
        try await r.sync.resolveThread("w1", resolved: true)
        #expect(isResolved(r) == true)
        // One the Mac sent before it had it.
        listed(r, false)
        #expect(isResolved(r) == true)
        // Its list has it: from here on the list is right, so a Reopen on the Mac shows at once.
        listed(r, true)
        listed(r, false)
        #expect(isResolved(r) == false)
    }

    @Test func aThreadTheMacNeverMarkedIsShownAsTheMacHasItAgain() async throws {
        let r = Rig(markStands: .milliseconds(400))
        r.sync.onSession(FakeSession(epoch: 7, features: ["coordinator"]))
        listed(r, false)
        try await r.sync.resolveThread("w1", resolved: true)
        listed(r, false)
        #expect(isResolved(r) == true)
        for _ in 0 ..< 500 where isResolved(r) == true {
            try await Task.sleep(for: .milliseconds(10))
            r.sync.flush()
        }
        #expect(isResolved(r) == false)
    }

    @Test func whyAThreadWasNotMarkedIsSaidInPlainWords() {
        #expect(resolveProblem(LinkError.noReply) == "Your Mac didn't answer in time. Try again.")
        #expect(resolveProblem(LinkError.linkLost("socket closed 1006")) == "Your Mac isn't connected right now.")
        #expect(resolveProblem(SyncError("Update Lantern on your Mac to resolve threads.")) == "Update Lantern on your Mac to resolve threads.")
        #expect(resolveProblem(CancellationError()) == "That didn't go through. Try again.")
    }

    @Test func aThreadStaysResolvedWhenTheMacSendsNoListAtAll() async throws {
        let r = Rig(markStands: .milliseconds(30))
        r.sync.onSession(FakeSession(epoch: 7, features: ["coordinator"]))
        listed(r, false)
        try await r.sync.resolveThread("w1", resolved: true)
        try await Task.sleep(for: .milliseconds(200))
        r.sync.flush()
        #expect(isResolved(r) == true)
    }

    @Test func turnsACoordinatorsAnsweringOfApprovalsOnAndOffAndAsksNothingOfAMacWithoutIt() async throws {
        let r = Rig()
        let old = FakeSession(epoch: 7, features: ["coordinator"])
        r.sync.onSession(old)
        await settle()
        #expect(!r.sync.hasAnswerApprovals)
        await #expect(throws: SyncError("Update Lantern on your Mac to change this.")) { try await r.sync.setAnswerApprovals("lead", on: true) }
        #expect(old.asked.filter { $0.op == "set_answer_approvals" }.isEmpty)
        let s = FakeSession(epoch: 8, features: ["coordinator", "answerapprovals"])
        r.sync.onSession(s)
        await settle()
        #expect(r.sync.hasAnswerApprovals)
        try await r.sync.setAnswerApprovals("lead", on: true)
        try await r.sync.setAnswerApprovals("lead", on: false)
        #expect(s.ops("set_answer_approvals") == [.setAnswerApprovals(.init(on: true, slot: "lead")), .setAnswerApprovals(.init(on: false, slot: "lead"))])
    }

    @Test func mergesFromThePhoneOnlyOnAMacThatChecksTheMergeAndSendsItTheProposalAndTheAnswer() async throws {
        let r = Rig()
        // A Mac with the story but not the check (one that would ignore the token and the answer): nothing is sent, and the button stays hidden.
        let old = FakeSession(epoch: 7, features: ["threadexperience"])
        r.sync.onSession(old)
        await settle()
        #expect(r.sync.hasThreadExperience && !r.sync.hasMergeConfirm)
        await #expect(throws: SyncError("Update Lantern on your Mac to merge from here.")) { try await r.sync.approveThreadMerge("w1", token: "00aa", confirmed: true) }
        #expect(old.asked.filter { $0.op == "approve_thread_merge" }.isEmpty)
        let s = FakeSession(epoch: 8, features: ["threadexperience", "mergeconfirm"])
        r.sync.onSession(s)
        await settle()
        #expect(r.sync.hasMergeConfirm)
        try await r.sync.approveThreadMerge("w1", token: "00aa11bb22cc33dd", confirmed: false)
        #expect(s.ops("approve_thread_merge") == [.approveThreadMerge(.init(confirmed: false, slot: "w1", token: "00aa11bb22cc33dd"))])
    }

    @Test func asksNothingOfAMacThatHasNoCoordinators() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, features: ["images"])
        r.sync.onSession(s)
        await settle()
        #expect(!r.sync.hasCoordinator)
        await #expect(throws: SyncError("Update Lantern on your Mac to start a coordinator.")) { try await r.sync.startCoordinator("/p") }
        await #expect(throws: SyncError("Update Lantern on your Mac to start suggested threads.")) { try await r.sync.startSuggested("lead", "s1") }
        await #expect(throws: SyncError("Update Lantern on your Mac to dismiss suggested threads.")) { try await r.sync.dismissSuggested("lead", "s1") }
        await #expect(throws: SyncError("Update Lantern on your Mac to resolve threads.")) { try await r.sync.resolveThread("w1", resolved: true) }
        #expect(s.asked.filter { ["start_coordinator", "start_suggested_thread", "dismiss_suggested_thread", "resolve_thread"].contains($0.op) }.isEmpty)
    }

    @Test func fetchesACardsPicturesOneByOneFromAMacThatListsShapeitliveAndAsksNothingOfOneThatDoesNot() async throws {
        let r = Rig()
        let old = FakeSession(epoch: 7, features: ["coordinator"])
        r.sync.onSession(old)
        await settle()
        #expect(!r.sync.hasShapeItLive)
        await #expect(throws: SyncError("Update Lantern on your Mac to see this.")) { try await r.sync.variationImage("a", requestId: "v1", index: 0) }
        #expect(old.asked.filter { $0.op == "permission_image" }.isEmpty)
        let s = FakeSession(epoch: 8, answers: ["permission_image": .object(["media_type": .string("image/jpeg"), "data": .string("AAEC")])], features: ["shapeitlive"])
        r.sync.onSession(s)
        await settle()
        #expect(r.sync.hasShapeItLive)
        let image = try await r.sync.variationImage("a", requestId: "v1", index: 2)
        #expect(image.mediaType == "image/jpeg" && image.data == "AAEC")
        #expect(s.ops("permission_image") == [.permissionImage(.init(index: 2, requestId: "v1", slot: "a"))])
    }

    @Test func aCardsAnswerGoesAsAnAllowWithTheChoiceAsItsMessageOnlyToAMacThatReadsCards() async throws {
        let r = Rig()
        let old = FakeSession(epoch: 7, features: [])
        r.sync.onSession(old)
        await settle()
        await #expect(throws: SyncError("Update Lantern on your Mac to see this.")) { try await r.sync.answerCard("a", requestId: "v1", message: #"{"choice":"none"}"#, words: "You picked none of these") }
        #expect(old.asked.filter { $0.op == "answer" }.isEmpty)
        let s = FakeSession(epoch: 8, features: ["shapeitlive"])
        r.sync.onSession(s)
        await settle()
        try await r.sync.answerCard("a", requestId: "v1", message: #"{"choice":"use","index":1}"#, words: "You picked Bar")
        #expect(s.ops("answer") == [.answer(.init(allow: true, answers: nil, message: #"{"choice":"use","index":1}"#, requestId: "v1", slot: "a"))])
    }
}

@Suite("Knobs")
@MainActor
struct KnobSyncTests {
    @Test func turnsAKnobAndReplaysOnlyOnAMacThatListsShapeitlive() async throws {
        let r = Rig()
        let old = FakeSession(epoch: 7, features: [])
        r.sync.onSession(old)
        await settle()
        await #expect(throws: SyncError("Update Lantern on your Mac to see this.")) { try await r.sync.tweakSet("a", requestId: "k1", id: "Card radius", value: 12) }
        await #expect(throws: SyncError("Update Lantern on your Mac to see this.")) { try await r.sync.tweakReplay("a", requestId: "k1") }
        #expect(old.asked.filter { $0.op == "tweak_set" || $0.op == "tweak_replay" }.isEmpty)
        let looks = FakeSession(epoch: 8, answers: ["tweak_preview": .object(["frames": .array([]), "video": .object(["data": .string("AAAA"), "duration_ms": .number(1200), "width": .number(414), "height": .number(900)])])], features: ["shapeitlive"])
        r.sync.onSession(looks)
        await settle()
        #expect(try await r.sync.tweakPreview("a", requestId: "k1", replay: true).video?.durationMs == 1200)
        _ = try await r.sync.tweakPreview("a", requestId: "k1", replay: false)
        // A replay is recorded first and is a few hundred kilobytes: it is given longer than a picture.
        #expect(zip(looks.asked, looks.waits).filter { $0.0.op == "tweak_preview" }.map(\.1) == [Sync.replayWait, nil])
        #expect(Session.phoneFeatures.contains("tweakvideo"))
        let s = FakeSession(epoch: 8, answers: ["tweak_set": .object(["value": .number(10)])], features: ["shapeitlive"])
        r.sync.onSession(s)
        await settle()
        // What the app has now comes back (it clamps), not what was asked.
        #expect(try await r.sync.tweakSet("a", requestId: "k1", id: "Card radius", value: 12) == 10)
        try await r.sync.tweakReplay("a", requestId: "k1")
        #expect(s.ops("tweak_set") == [.tweakSet(.init(id: "Card radius", requestId: "k1", slot: "a", value: 12))])
        #expect(s.ops("tweak_replay") == [.tweakReplay(.init(requestId: "k1", slot: "a"))])
    }
}

@MainActor
@Suite("Ship")
struct ShipRequestTests {
    private func offer(_ action: String, _ which: String? = nil) -> RemoteShipOffer {
        RemoteShipOffer(action: action, steps: [], token: String(repeating: "a", count: 64), which: which)
    }

    private static let card: JSONValue = .object(["folder": .string("/p"), "state": .string("ready"), "title": .string("Lantern"), "installed": .string("0.1.189"), "installed_dev": .bool(false), "needs": .string("both"), "draft": .string("ready"), "draft_note": .string(""), "changes": .array([]), "more_changes": .bool(false), "problems": .array([]), "offers": .array([])])

    @Test func readsTheCardStartsAndStopsOnlyWithTheShipsTokenAndSaysShipInItsHello() async throws {
        #expect(Session.phoneFeatures.contains("ship"))
        // And that it draws widgets: without it the Mac sends none and asks Claude for none.
        #expect(Session.phoneFeatures.contains("widgets"))
        let r = Rig()
        let s = FakeSession(epoch: 7, answers: ["ship": Self.card, "ship_prepare": .object(["nonce": .string("c0de")])], features: ["ship"])
        r.sync.onSession(s)
        await settle()
        #expect(r.sync.has("ship"))
        let card = try await r.sync.ship("/p")
        #expect(card.title == "Lantern" && card.state == "ready")
        try await r.sync.shipStart("/p", offer("ship", "both"))
        try await r.sync.shipStart("/p", offer("publish"))
        try await r.sync.shipStop("/p")
        try await r.sync.shipLive("/p", token: "ab12")
        try await r.sync.shipLive("/p", token: nil)
        let token = String(repeating: "a", count: 64)
        #expect(s.ops("ship") == [.ship(.init(folder: "/p"))])
        #expect(s.ops("ship_start") == [.shipStart(.init(action: "ship", folder: "/p", nonce: "c0de", token: token, which: "both")), .shipStart(.init(action: "publish", folder: "/p", nonce: "c0de", token: token))])
        // Each start asks for its own code first, for exactly that offer.
        #expect(s.ops("ship_prepare") == [.shipPrepare(.init(folder: "/p", token: token)), .shipPrepare(.init(folder: "/p", token: token))])
        #expect(s.asked.map(\.op).filter { $0.hasPrefix("ship_") && $0 != "ship_stop" && $0 != "ship_live" } == ["ship_prepare", "ship_start", "ship_prepare", "ship_start"], "the code is asked for right before each start")
        #expect(s.ops("ship_stop") == [.shipStop(.init(folder: "/p"))])
        #expect(s.ops("ship_live") == [.shipLive(.init(folder: "/p", token: "ab12")), .shipLive(.init(folder: "/p"))])
    }

    @Test func neverAsksAMacToInstallOrRollBackOrAnythingButAShipOrAPublish() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, features: ["ship"])
        r.sync.onSession(s)
        await settle()
        for bad in [offer("install"), offer("rollback"), offer("trust"), offer("ship", nil), offer("ship", "all"), offer("publish", "mac")] {
            await #expect(throws: SyncError("A phone can start a ship or a publish. Do the rest on your Mac.")) { try await r.sync.shipStart("/p", bad) }
        }
        await #expect(throws: SyncError("That offer isn't one your Mac made.")) { try await r.sync.shipStart("/p", RemoteShipOffer(action: "ship", steps: [], token: "abc", which: "both")) }
        #expect(s.ops("ship_start").isEmpty && s.ops("ship_prepare").isEmpty, "nothing reached the Mac")
    }

    @Test func doesNotStartWhenTheMacRefusesTheConfirmCode() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, fail: ["ship_prepare": "That isn't an offer your Mac showed."], features: ["ship"])
        r.sync.onSession(s)
        await settle()
        // The Mac answered the prepare with an error (or the card is gone): the start is never sent.
        await #expect(throws: (any Error).self) { try await r.sync.shipStart("/p", offer("ship", "both")) }
        #expect(s.ops("ship_start").isEmpty, "no start without a code from the Mac")
    }

    @Test func asksNothingOfAMacThatHasNoShipCard() async {
        let r = Rig()
        let s = FakeSession(epoch: 7, features: ["images"])
        r.sync.onSession(s)
        await settle()
        #expect(!r.sync.has("ship"))
        await #expect(throws: SyncError("Update Lantern on your Mac to ship from here.")) { try await r.sync.ship("/p") }
        await #expect(throws: SyncError("Update Lantern on your Mac to ship from here.")) { try await r.sync.shipStart("/p", offer("ship", "both")) }
        await #expect(throws: SyncError("Update Lantern on your Mac to ship from here.")) { try await r.sync.shipStop("/p") }
        await #expect(throws: SyncError("Update Lantern on your Mac to ship from here.")) { try await r.sync.shipLive("/p", token: "ab") }
        #expect(s.asked.filter { $0.op.hasPrefix("ship") }.isEmpty)
    }
}

@MainActor
@Suite("Drawing held while the chat glides")
struct HeldDrawTests {
    final class Due { var draws: [@MainActor () -> Void] = [] }

    private func word(_ text: String, seq: Int) -> SyncAction {
        .pushed(.event(.init(event: .textDelta(.init(blockId: "b", text: text)), seq: seq, slot: "a")))
    }

    private func held(most: Duration = .seconds(60)) -> (Sync, Due) {
        let due = Due()
        let sync = Sync(schedule: { due.draws.append($0) })
        sync.holdDraws(most: most)
        return (sync, due)
    }

    private func run(_ due: Due) {
        let draws = due.draws
        due.draws = []
        draws.forEach { $0() }
    }

    @Test func whatComesWhileHeldIsGatheredAndDrawnAtTheRelease() {
        let (sync, due) = held()
        sync.apply(word("Hello ", seq: 1))
        run(due)
        sync.apply(word("there", seq: 2))
        run(due)
        #expect(sync.state.views["a"] == nil)
        sync.releaseDraws()
        #expect(sync.state.views["a"]?.seq == 2)
    }

    @Test func afterTheReleaseItDrawsAsEver() {
        let (sync, due) = held()
        sync.releaseDraws()
        sync.apply(word("Hello", seq: 1))
        run(due)
        #expect(sync.state.views["a"]?.seq == 1)
    }

    /// A request reads the state it has just changed: asked outright, it is drawn.
    @Test func aDrawAskedForOutrightStillHappens() {
        let (sync, _) = held()
        sync.apply(word("Hello", seq: 1))
        sync.flush()
        #expect(sync.state.views["a"]?.seq == 1)
    }

    @Test func aHoldNobodyReleasesEndsByItself() async {
        let (sync, due) = held(most: .milliseconds(20))
        sync.apply(word("Hello", seq: 1))
        run(due)
        for _ in 0 ..< 200 where sync.state.views["a"] == nil { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(sync.state.views["a"]?.seq == 1)
    }

    @Test func aLaterHoldIsNotEndedByTheEarlierOnesLimit() async {
        let (sync, due) = held(most: .milliseconds(20))
        sync.releaseDraws()
        sync.holdDraws(most: .seconds(60))
        sync.apply(word("Hello", seq: 1))
        run(due)
        try? await Task.sleep(for: .milliseconds(100))
        #expect(sync.state.views["a"] == nil)
    }
}

@MainActor
struct AnsweringACommand {
    /// The Mac adds Enter itself, and refuses a reply with a line break in it.
    @Test(arguments: [("y", "y"), ("", ""), ("4/0Ab-c_d\n", "4/0Ab-c_d"), ("a b\r\n", "a b")])
    func theReplyGoesWithoutLineBreaks(typed: String, sent: String) async throws {
        let r = Rig()
        let mac = FakeSession(epoch: 1)
        r.sync.onSession(mac)
        try await r.sync.shellInput("a", id: "ph-1", typed)
        #expect(mac.ops("shell_input") == [.shellInput(.init(id: "ph-1", slot: "a", text: sent))])
    }
}
