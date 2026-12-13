import Foundation
import LanternLive
import Testing

@Suite struct CardPropsTests {
    @Test func readsWhatTheMacSendsAsAStringInsideThePush() throws {
        let p = try #require(cardProps(#"{"project":"lantern","status":"needs_you","since":5,"title":"Release 0.1.63","steps_done":3,"steps_total":5,"needs":"command","plan":43}"#))
        #expect(p == CardProps(project: "lantern", status: .needsYou, since: 5, title: "Release 0.1.63", stepsDone: 3, stepsTotal: 5, needs: "command", plan: 43))
        #expect(cardProps("not json") == nil)
    }

    @Test func aStatusItDoesntKnowReadsAsWorking() throws {
        #expect(try #require(cardProps(#"{"project":"x","status":"paused","since":1}"#)).status == .working)
    }

    @Test func aSummaryCarriesItsChatsAndCounts() throws {
        let p = try #require(cardProps(#"{"project":"Lantern","status":"working","since":1,"chats":[{"project":"web","status":"needs_you"},{"project":"app","status":"working","title":"Fix","since":9}],"counts":{"needs_you":1,"working":2,"done":0,"failed":0}}"#))
        #expect(p.chats?.count == 2 && p.chats?[1].since == 9 && p.counts?.working == 2)
    }
}

@Suite struct ChatCardLookTests {
    func props(_ status: CardStatus, _ extra: (inout CardProps) -> Void = { _ in }) -> CardProps {
        var p = CardProps(project: "lantern", status: status, since: 1)
        extra(&p)
        return p
    }

    @Test func saysTheStateInAWordWithItsSymbolAndHue() {
        #expect(chatLook(props(.working), stale: false) .words == "Working")
        #expect(chatLook(props(.needsYou), stale: false).words == "Needs you")
        #expect(chatLook(props(.done), stale: false).hue == .done)
        #expect(chatLook(props(.failed), stale: false).words == "Stopped")
        #expect(chatLook(props(.failed), stale: false).symbol == "xmark.octagon.fill")
    }

    @Test func aStaleCardSaysItIsNotUpdatingInsteadOfWorking() {
        let l = chatLook(props(.working), stale: true)
        #expect(l.words == "Not updating" && l.hue == .stale && l.symbol == "zzz" && !l.timer)
        #expect(chatLook(props(.done), stale: true).words == "Done")
    }

    @Test func countsStepsAndSaysWhatAChatThatNeedsYouAsks() {
        let l = chatLook(props(.needsYou) { $0.stepsDone = 7; $0.stepsTotal = 5; $0.needs = "edit"; $0.plan = 120 }, stale: false)
        #expect(l.steps == StepsLook(done: 5, total: 5, words: "All 5 steps done"))
        #expect(l.asks == "Wants to change a file")
        #expect(l.plan == PlanLook(percent: 100, hue: .failed))
        #expect(chatLook(props(.working) { $0.stepsDone = 2; $0.stepsTotal = 5 }, stale: false).compact == "2/5")
        #expect(chatLook(props(.working) { $0.plan = 50 }, stale: false).plan == PlanLook(percent: 50, hue: .stale))
        #expect(chatLook(props(.working) { $0.plan = 85 }, stale: false).plan?.hue == .needsYou)
        #expect(chatLook(props(.working), stale: false).steps == nil)
    }
}

@Suite struct SummaryLookTests {
    func summary(_ chats: [CardChat], _ counts: CardCounts, status: CardStatus = .working) -> CardProps {
        var p = CardProps(project: "Lantern", status: status, since: 1)
        p.chats = chats
        p.counts = counts
        return p
    }

    @Test func headsWithWhatNeedsYouAndWhatWorks() {
        let l = summaryLook(summary([], CardCounts(needsYou: 1, working: 2, done: 3, failed: 0)), stale: false)
        #expect(l.headline == "1 needs you · 2 working")
        #expect(summaryLook(summary([], CardCounts(needsYou: 2, working: 0, done: 0, failed: 0)), stale: false).headline == "2 need you")
        #expect(summaryLook(summary([], CardCounts(needsYou: 0, working: 0, done: 2, failed: 1)), stale: false).headline == "2 done · 1 stopped")
        #expect(summaryLook(summary([], CardCounts(needsYou: 0, working: 0, done: 0, failed: 0)), stale: false).headline == "Nothing running")
        #expect(summaryLook(summary([], CardCounts(needsYou: 1, working: 0, done: 0, failed: 0)), stale: true).headline == "Not updating")
    }

    @Test func listsThreeChatsAndSaysHowManyMore() {
        let chats = (0 ..< 5).map { CardChat(project: "p\($0)", status: .working) }
        let l = summaryLook(summary(chats, CardCounts(needsYou: 0, working: 6, done: 0, failed: 0)), stale: false)
        #expect(l.rows.map(\.project) == ["p0", "p1", "p2"])
        #expect(l.more == 3)
        #expect(l.compact == "6")
        #expect(summaryLook(summary([], CardCounts(needsYou: 2, working: 1, done: 0, failed: 0)), stale: false).compact == "2!")
        #expect(summaryLook(summary([], CardCounts(needsYou: 0, working: 0, done: 1, failed: 0)), stale: false).compact == "✓")
    }
}
