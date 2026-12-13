import Foundation
import LanternLive
import LanternProtocol
import LanternView
import Testing

@MainActor
private final class FakeCard: LiveCardHandle {
    let id: String
    let props: CardProps?
    let token: String?
    var ended = false
    var take: ((String) -> Void)?

    init(id: String, props: CardProps? = nil, token: String? = "ab".repeat(32)) {
        self.id = id
        self.props = props
        self.token = token
    }

    func pushToken() async -> String? { token }
    func onToken(_ take: @escaping (String) -> Void) { self.take = take }
    func end() async { ended = true }
}

private extension String {
    func `repeat`(_ n: Int) -> String { String(repeating: self, count: n) }
}

@MainActor
private final class Maker: LiveCardMaker {
    var started: [FakeCard] = []
    var left: [FakeCard] = []
    var refuse = false

    func start(_ props: CardProps, staleAt _: Date) throws -> any LiveCardHandle {
        if refuse { throw CocoaError(.featureUnsupported) }
        let card = FakeCard(id: "c\(started.count)", props: props)
        started.append(card)
        return card
    }

    func onLockScreen() -> [any LiveCardHandle] { left + started }
}

@MainActor
private final class Rig {
    let maker = Maker()
    var told: [(card: RemoteLiveCard?, start: String?)] = []
    var ended = false
    var now = 5000
    lazy var cards = SummaryCards(maker: maker, tell: { [unowned self] card, start in
        told.append((card, start))
        return ended
    }, now: { [unowned self] in now })
}

private func world(summary: Bool = true, connected: Bool = true, foreground: Bool = true, busy: Bool = true) -> LiveWorld {
    LiveWorld(summary: summary, connected: connected, foreground: foreground, busy: busy)
}

@MainActor
@Suite struct SummaryCardsTests {
    @Test func startsInFrontConnectedWhileAChatWorksAndHandsTheMacItsToken() async {
        let r = Rig()
        for w in [world(busy: false), world(foreground: false), world(connected: false), world(summary: false)] { await r.cards.look(w) }
        #expect(r.maker.started.isEmpty)
        await r.cards.look(world())
        #expect(r.maker.started.count == 1)
        #expect(r.maker.started[0].props?.chats == [])
        #expect(r.told.map(\.card) == [RemoteLiveCard(project: "Lantern", since: 5000, slot: "", summary: true, token: "ab".repeat(32))])
        await r.cards.look(world())
        #expect(r.maker.started.count == 1)
    }

    @Test func isLeftToTheMacToEndAndTheNextBusySpellInFrontStartsANewOne() async {
        let r = Rig()
        await r.cards.look(world())
        await r.cards.look(world(busy: false))
        #expect(!r.maker.started[0].ended)
        await r.cards.look(world(foreground: false))
        #expect(r.maker.started.count == 1)
        await r.cards.look(world())
        #expect(r.maker.started.count == 2)
        #expect(r.maker.started[0].ended)
    }

    @Test func isStartedAfreshBeforeIOSWouldEndIt() async {
        let r = Rig()
        await r.cards.look(world())
        r.now += summaryRenewMs
        await r.cards.look(world(foreground: false))
        await r.cards.look(world())
        #expect(r.maker.started.count == 2)
    }

    @Test func endsTheCardsLeftOnTheLockScreenOnceItHasStartedItsOwnAndNotBefore() async {
        let r = Rig()
        r.maker.left = [FakeCard(id: "old1"), FakeCard(id: "old2")]
        await r.cards.look(world(foreground: false))
        #expect(r.maker.left.map(\.ended) == [false, false])
        await r.cards.look(world())
        #expect(r.maker.left.map(\.ended) == [true, true])
        #expect(r.maker.started.count == 1 && !r.maker.started[0].ended)
    }

    @Test func endsNothingWhenIOSWontStartItsOwnCard() async {
        let r = Rig()
        r.maker.left = [FakeCard(id: "old")]
        r.maker.refuse = true
        await r.cards.look(world())
        #expect(!r.maker.left[0].ended)
    }

    @Test func startsTheNextOneWhenTheMacSaysItEndedTheLastWhileThePhoneWasAway() async {
        let r = Rig()
        await r.cards.look(world())
        r.ended = true
        await r.cards.connected()
        await r.cards.look(world())
        #expect(r.maker.started.count == 2)
        #expect(r.maker.started[0].ended)
    }

    @Test func isToldToTheMacAgainWhenTheConnectionComesBack() async {
        let r = Rig()
        await r.cards.look(world())
        await r.cards.connected()
        #expect(r.told.count == 2)
        #expect(r.told[1].card == r.told[0].card)
    }
}

@MainActor
@Suite struct StartTokenTests {
    static let start = "5a".repeat(40)

    @Test func handsTheMacTheStartTokenAtOnceAndOnEveryConnectionWithNoCard() async {
        let r = Rig()
        await r.cards.takeStartToken(Self.start)
        #expect(r.told.count == 1 && r.told[0].card == nil && r.told[0].start == Self.start)
        r.told = []
        await r.cards.connected()
        #expect(r.told.count == 1 && r.told[0].card == nil && r.told[0].start == Self.start)
    }

    @Test func sendsTheStartTokenWithTheCardAndTheCardAgainWithANewToken() async {
        let r = Rig()
        await r.cards.takeStartToken(Self.start)
        await r.cards.look(world())
        #expect(r.told.last?.card?.summary == true && r.told.last?.start == Self.start)
        let fresh = "6b".repeat(40)
        await r.cards.takeStartToken(fresh)
        #expect(r.told.last?.card?.summary == true && r.told.last?.start == fresh)
    }

    @Test func takesOnlyWhatLooksLikeApplesToken() async {
        let r = Rig()
        await r.cards.takeStartToken("not a token")
        await r.cards.takeStartToken("../../x")
        #expect(r.told.isEmpty)
    }
}
