import LanternProtocol
import LanternSync
import Testing

/// A message as the chat's saved history tells of it: no sender.
private func replayed(_ text: String, at: Int, images: Int = 1, record: String? = nil) -> RemoteEvent {
    .userText(.init(at: at, images: images, record: record, sentBy: nil, text: text))
}

/// A message as the Mac tells of it when it takes it.
private func told(_ text: String, at: Int, by: String, images: Int = 1, record: String? = nil) -> RemoteEvent {
    .userText(.init(at: at, images: images, record: record, sentBy: by, text: text))
}

private func view(_ events: [RemoteEvent], hidden: Int = 0, done: Bool = true) -> ChatView {
    reduce(SyncState(), .pushed(.reset(.init(done: done, events: events, hidden: hidden, page: 0, seq: events.count, slot: "a")))).views["a"]!
}

private func kept(_ cid: String = "m-1", text: String = "look", sentAt: Int = 5000, at: Int? = 5000, toldAt: Int? = nil,
                  slot: String = "a", epoch: Int? = 1, session: String? = "s", tookAt: Int? = nil) -> SentPhotos {
    SentPhotos(clientId: cid, slot: slot, epoch: epoch, session: session, text: text, sentAt: sentAt, at: at, toldAt: toldAt, tookAt: tookAt, files: ["\(cid).jpg"])
}

private func place(_ records: inout [SentPhotos], _ view: inout ChatView, slot: String = "a", epoch: Int? = 1, session: String? = "s") {
    putBackPhotos(&records, in: &view, slot: slot, epoch: epoch, session: session, uri: { "kept:\($0)" })
}

/// Each message's pictures, in the chat's order.
private func pictures(_ view: ChatView) -> [[String]] {
    view.items.compactMap { if case let .user(u) = $0 { u.thumbs } else { nil } }
}

private func shown(_ records: [SentPhotos], _ events: [RemoteEvent], hidden: Int = 0, done: Bool = true, epoch: Int? = 1, session: String? = "s") -> [[String]] {
    var records = records
    var chat = view(events, hidden: hidden, done: done)
    place(&records, &chat, epoch: epoch, session: session)
    return pictures(chat)
}

@Suite("Pictures put back on the message they were sent with")
struct SentPhotosTests {
    /// The Mac tells of a message again while only some of its pictures are here: each stays in its own place.
    @Test func keepWhichIsWhichWhenTheMessageIsToldOfAgain() {
        var message = UserItem(id: "local-m-1", text: "look", at: 5000, sentBy: nil)
        (message.images, message.thumbs, message.places, message.gone) = (3, ["kept:two.jpg"], [1], [0])
        var chat = view([])
        chat.items = [.user(message)]
        var state = SyncState()
        state.views["a"] = chat
        let next = reduce(state, .pushed(.event(.init(event: told("look", at: 6000, by: "phone:m-1", images: 3), seq: 1, slot: "a"))))
        let again = next.views["a"]?.items.compactMap { if case let .user(u) = $0 { u } else { nil } }.first
        #expect(again?.thumbs == ["kept:two.jpg"] && again?.places == [1] && again?.gone == [0], "\(String(describing: again))")
    }

    /// Two lists can name one message: the one that fits it is used, wherever it comes in them.
    @Test func thatDontFitAMessageDoNotKeepAnotherOfItsNameOffIt() {
        var sent = kept()
        sent.record = "r"
        var fetched = kept("record:r")
        (fetched.record, fetched.files, fetched.places, fetched.gone) = ("r", ["two.jpg"], [1], [0])
        var records = [sent, fetched]
        var chat = view([])
        var message = UserItem(id: "u", text: "look", at: 5000, sentBy: nil)
        (message.images, message.record) = (3, "r")
        chat.items = [.user(message)]
        place(&records, &chat)
        #expect(pictures(chat) == [["kept:two.jpg"]])
    }

    @Test func goBackOnTheMessageTheHistoryDatesAsItWasSent() {
        var records = [kept()]
        var chat = view([replayed("look", at: 5800)])
        place(&records, &chat)
        #expect(pictures(chat) == [["kept:m-1.jpg"]])
        // What the history dates it is written down, to find it exactly the next time.
        #expect(records[0].toldAt == 5800)
    }

    @Test func learnWhenTheMacSaysTheyWereSentAndInWhichConversation() {
        var records = [kept(at: nil, session: nil)]
        var chat = view([told("look", at: 7000, by: "phone:m-1")])
        place(&records, &chat)
        #expect(records[0].at == 7000 && records[0].session == "s")
        #expect(pictures(chat) == [["kept:m-1.jpg"]])
    }

    /// Other words, another number of pictures, dated before it was sent, or long after.
    @Test(arguments: [replayed("look!", at: 5500), replayed("look", at: 5500, images: 2), replayed("look", at: 3000), replayed("look", at: 125_001)])
    func stayOffAMessageThatIsntTheirs(_ event: RemoteEvent) {
        #expect(shown([kept()], [event]) == [[]])
    }

    @Test func stayOffWhenTwoMessagesCouldBeTheirs() {
        #expect(shown([kept()], [replayed("look", at: 5500), replayed("look", at: 9000)]) == [[], []])
    }

    @Test func stayOffWhenTwoSendsCouldBeThatMessage() {
        #expect(shown([kept("m-1"), kept("m-2", sentAt: 5200, at: 5200)], [replayed("look", at: 5500)]) == [[]])
    }

    /// Without the Mac's time there is nothing sure to go by, and one the Mac never told of could be the message another's time
    /// fits.
    @Test func aSendTheMacNeverToldOfIsNeverPutBackAndHoldsBackItsLookAlikes() {
        #expect(shown([kept(at: nil)], [replayed("look", at: 5500)]) == [[]])
        #expect(shown([kept("m-1"), kept("m-2", sentAt: 5100, at: nil)], [replayed("look", at: 5600)]) == [[]])
    }

    /// A send abandoned, or whose echo was missed, holds back only what could be it: not every later message like it.
    @Test func aSendTheMacNeverToldOfHoldsNothingBackLongAfter() {
        let later = [replayed("look", at: 1_000_500)]
        let sure = kept("m-1", sentAt: 1_000_000, at: 1_000_000)
        #expect(shown([sure, kept("m-2", sentAt: 5000, at: nil)], later) == [["kept:m-1.jpg"]])
        #expect(shown([sure, kept("m-2", sentAt: 5000, at: nil, tookAt: 9000)], later) == [["kept:m-1.jpg"]])
        // Taken by the Mac only long after it was written (it waited for the Mac): it can be anything dated until then.
        #expect(shown([sure, kept("m-2", sentAt: 5000, at: nil, tookAt: 1_000_400)], later) == [[]])
    }

    /// The Mac's own name for a message with pictures says whose they are, whatever its words and date say.
    @Test func goBackByTheMacsNameForTheMessage() {
        var records = [kept()]
        var chat = view([told("look", at: 7000, by: "phone:m-1", record: "r1")])
        place(&records, &chat)
        #expect(records[0].record == "r1")
        #expect(shown(records, [replayed("something else", at: 999_000, record: "r1")]) == [["kept:m-1.jpg"]])
        // And only that one.
        #expect(shown(records, [replayed("look", at: 7000, record: "r2")]) == [[]])
    }

    /// Pictures fetched from the Mac are known by its name alone, and hold nothing else back.
    @Test func fetchedPicturesNeverStandInTheWayOfSentOnes() {
        var fetched = kept("record:r9", sentAt: 5200, at: nil)
        fetched.record = "r9"
        #expect(shown([kept(), fetched], [replayed("look", at: 5500)]) == [["kept:m-1.jpg"]])
        #expect(shown([fetched], [replayed("look", at: 5500)]) == [[]])
        #expect(shown([fetched], [replayed("look", at: 5500, record: "r9")]) == [["kept:record:r9.jpg"]])
    }

    @Test func stayInTheirOwnChat() {
        #expect(shown([kept(session: "other")], [replayed("look", at: 5500)]) == [[]])
        // No conversation known: the slot, in the same run of Lantern's only.
        #expect(shown([kept(epoch: 1, session: nil)], [replayed("look", at: 5500)], epoch: 2) == [[]])
        #expect(shown([kept(slot: "b", session: nil)], [replayed("look", at: 5500)]) == [[]])
        #expect(shown([kept(session: nil)], [replayed("look", at: 5500)]) == [["kept:m-1.jpg"]])
    }

    /// With earlier turns not loaded, the message itself may be among them and this one a later look-alike.
    @Test func wantAMessageDatedRightAwayWhenTheHistoryLoadedDoesntReachBack() {
        #expect(shown([kept()], [replayed("look", at: 65_000)], hidden: 3) == [[]])
        #expect(shown([kept()], [replayed("look", at: 6000)], hidden: 3) == [["kept:m-1.jpg"]])
        #expect(shown([kept()], [replayed("hello", at: 1000, images: 0), replayed("look", at: 65_000)], hidden: 3) == [[], ["kept:m-1.jpg"]])
    }

    @Test func waitForTheWholeHistory() {
        #expect(shown([kept()], [replayed("look", at: 5500)], done: false) == [[]])
    }

    @Test func neverGoOnAMessageFromTheMacOrAnotherPhone() {
        #expect(shown([kept()], [told("look", at: 5500, by: "desktop")]) == [[]])
        #expect(shown([kept()], [told("look", at: 5500, by: "other:m-9")]) == [[]])
    }

    @Test func areFoundExactlyOnceTheirDateInTheHistoryIsKnown() {
        #expect(shown([kept(toldAt: 5800)], [replayed("look", at: 5800), replayed("look", at: 5900)]) == [["kept:m-1.jpg"], []])
        #expect(shown([kept(toldAt: 5800)], [replayed("look", at: 5900)]) == [[]])
    }

    @Test func goBackOnPicturesSentWithNoWords() {
        #expect(shown([kept(text: "")], [replayed("", at: 5400)]) == [["kept:m-1.jpg"]])
    }
}
