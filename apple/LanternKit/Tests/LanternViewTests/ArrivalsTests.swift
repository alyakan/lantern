import LanternSync
import Testing
@testable import LanternView

private func you(_ id: String, sending: Bool = false) -> TimelineRow {
    var u = UserItem(id: id, text: id, at: nil, sentBy: nil)
    u.sending = sending
    return .user(u, showTime: false)
}

private func said(_ id: String, text: String = "hi") -> TimelineRow {
    .assistant(AssistantItem(id: id, text: text, streaming: true), files: [])
}

private func prompt(_ id: String, _ state: PromptState) -> TimelineRow {
    .prompt(PromptItem(id: id, toolName: "ExitPlanMode", input: nil, state: state, by: nil))
}

@Suite("How rows arrive in a chat")
struct ArrivalsTests {
    /// What the chat first draws, or a whole chat landing, is not an arrival: it just is.
    @Test func theFirstDrawIsNotAnimated() {
        var arrivals = Arrivals()
        let plan = arrivals.plan([you("a"), said("b"), said("c")])
        #expect(!plan.animate)
        #expect(plan.added.count == 3)
    }

    /// A waiting message moving under its turn's end eases there: the same rows in another order are a change to animate,
    /// with nothing new to count or follow.
    @Test func aRowThatMovesIsAnimatedAndIsNotNews() {
        var arrivals = Arrivals()
        let first = arrivals.plan([you("a"), you("two"), said("b")])
        let moved = arrivals.plan([you("a"), said("b"), you("two")])
        #expect(moved.animate && moved.token == first.token + 1)
        #expect(moved.added.isEmpty && moved.news == 0 && !moved.own)
    }

    /// A row or two at the foot of a chat already drawn comes in with motion.
    @Test func aRowAtTheFootIsAnimated() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a"), said("b")])
        let plan = arrivals.plan([you("a"), said("b"), said("c")])
        #expect(plan.animate)
        #expect(plan.added == ["a-c"])
        #expect(!plan.own)
    }

    /// A page of history, or the rest of a chat coming at once, is not animated (it flashed).
    @Test func aPageOfHistoryIsNot() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("z"), said("y")])
        let page = (0 ..< 20).map { said("old\($0)") }
        #expect(!arrivals.plan(page + [you("z"), said("y")]).animate)
    }

    /// A streaming reply's words change on every token: the same plan comes back, so nothing is animated or redrawn for it.
    @Test func streamingTextIsTheSamePlan() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a")])
        let first = arrivals.plan([you("a"), said("b", text: "He")])
        let later = arrivals.plan([you("a"), said("b", text: "Hello there, this is long")])
        #expect(first == later)
        #expect(later.token == first.token)
    }

    /// Your own message, sent from this phone, is told apart from one that came from the Mac.
    @Test func yourOwnSendIsKnown() {
        var arrivals = Arrivals()
        _ = arrivals.plan([said("b")])
        #expect(arrivals.plan([said("b"), you("local-m-1", sending: true)]).own)
        #expect(!arrivals.plan([said("b"), you("local-m-1", sending: true), you("from-the-mac")]).own)
    }

    /// A prompt answered stays the same row but changes its shape, and that is animated (it swaps its open card for a small one).
    @Test func aRowThatChangesShapeIsAnimated() {
        var arrivals = Arrivals()
        let open = arrivals.plan([said("b"), prompt("p1", .open)])
        let answered = arrivals.plan([said("b"), prompt("p1", .allowed)])
        #expect(answered.animate)
        #expect(answered.token == open.token + 1)
        #expect(answered.added.isEmpty)
    }

    /// A reply that becomes the turn's summary keeps its place and is animated as a change.
    @Test func aReplyTurningIntoItsSummaryIsAChange() {
        var arrivals = Arrivals()
        let before = arrivals.plan([you("a"), said("b")])
        let summary = TimelineRow.summary(SummaryRow(item: AssistantItem(id: "b", text: "hi", streaming: false), chips: [], durationMs: 1000, files: [], result: TurnResult(tests: nil, files: [])))
        let after = arrivals.plan([you("a"), summary])
        #expect(after.token == before.token + 1)
        #expect(after.animate)
    }

    /// A card leaving (a prompt answered somewhere else is dropped from the list) is animated too.
    @Test func aRowLeavingIsAnimated() {
        var arrivals = Arrivals()
        _ = arrivals.plan([said("b"), prompt("p1", .open)])
        #expect(arrivals.plan([said("b")]).animate)
    }

    @Test func eachKindArrivesItsOwnWay() {
        #expect(you("a").arrival == .own)
        #expect(said("b").arrival == .reply)
        #expect(prompt("p", .open).arrival == .card)
        #expect(TimelineRow.day(key: "d", label: "Today").arrival == .quiet)
    }

    /// The chat is pulled to its foot only when it was at the foot, or the arrival is the reader's own message.
    @Test func followsTheFootOnlyWhenItWasThere() {
        #expect(Foot.pinned(distance: 0))
        #expect(Foot.pinned(distance: 60))
        #expect(!Foot.pinned(distance: 400))
        #expect(Foot.follows(pinned: true, own: false))
        #expect(!Foot.follows(pinned: false, own: false))
        #expect(Foot.follows(pinned: false, own: true))
    }
}

/// A scroll sample: where the bottom of what is visible is, and where the end of the chat is (its content and what sits under the box).
private func at(_ maxY: Double, of end: Double = 2000) -> FootState.Sample { .init(maxY: maxY, end: end) }

@Suite("Whether the reader is at the foot of the chat")
struct FootStateTests {
    /// A chat that opens at its foot, with the reader there.
    private func atTheFoot() -> FootState {
        var foot = FootState()
        foot.scrolled(to: at(2000))
        return foot
    }

    /// A scroll that is not the reader's finger and not the chat's own (the status-bar tap to the top) is still the reader leaving.
    @Test func aScrollToTheTopFromAnythingLeavesTheFoot() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1500))
        foot.scrolled(to: at(700))
        foot.scrolled(to: at(100))
        #expect(!foot.pinned)
    }

    /// A reply that grows under a reader at rest (or under a finger resting on the screen) is not the reader moving: they stay pinned.
    @Test func contentGrowingUnderAStillReaderKeepsThemPinned() {
        var foot = atTheFoot()
        foot.scrolled(to: at(2000, of: 2300))
        foot.scrolled(to: at(2000, of: 2900))
        #expect(foot.pinned)
    }

    /// The chat following the growth (its own scroll toward the foot) never unpins.
    @Test func theChatsOwnScrollToTheFootKeepsThemPinned() {
        var foot = atTheFoot()
        foot.scrolled(to: at(2000, of: 2400))
        foot.scrolled(to: at(2200, of: 2400))
        foot.scrolled(to: at(2400, of: 2400))
        #expect(foot.pinned)
    }

    /// Found in the simulator: as a tall card lands, the visible bottom settles by a point or two while the chat grows by hundreds.
    /// That is the layout, not the reader, and must not bring up the jump button.
    @Test func layoutSettlingWhileTheChatGrowsIsNotTheReaderLeaving() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1998.8, of: 2230))
        foot.scrolled(to: at(1998.8, of: 2230))
        #expect(foot.pinned)
        // A slow drag away, a point or two a frame, does leave once it has gone a little way.
        for step in 1 ... 20 { foot.scrolled(to: at(1998.8 - Double(step) * 1.5, of: 2230)) }
        #expect(!foot.pinned)
    }

    /// Found in the simulator: a glide to the foot starts from where the chat was, so its first sample is the visible bottom jumping back
    /// by the height of what just arrived. That is the chat's own scroll and never the reader leaving.
    @Test func theChatsOwnGlideStartingBackIsNotTheReaderLeaving() {
        var foot = atTheFoot()
        foot.scrolled(to: at(2000, of: 2230))
        foot.scrolled(to: at(2230, of: 2230))
        foot.scrolled(to: at(2000, of: 2230), byChat: true)
        foot.scrolled(to: at(2100, of: 2230), byChat: true)
        #expect(foot.pinned)
        foot.scrolled(to: at(2230, of: 2230), byChat: true)
        #expect(foot.pinned)
        // Once the glide is over a finger leaving counts again.
        foot.scrolled(to: at(2100, of: 2230))
        #expect(!foot.pinned)
    }

    /// A finger that drags up during the chat's glide is the reader leaving: the glide's allowance is only for moves nobody's finger made.
    @Test func aFingerDuringAGlideIsTheReadersNotTheChats() {
        #expect(Foot.chatScrolling(gliding: true, fingerMoving: false))
        #expect(!Foot.chatScrolling(gliding: true, fingerMoving: true))
        #expect(!Foot.chatScrolling(gliding: false, fingerMoving: false))
        var foot = atTheFoot()
        foot.scrolled(to: at(2000, of: 2230), byChat: Foot.chatScrolling(gliding: true, fingerMoving: false))
        foot.scrolled(to: at(1700, of: 2230), byChat: Foot.chatScrolling(gliding: true, fingerMoving: true))
        #expect(!foot.pinned)
    }

    /// The chat getting shorter (a card collapsing) lowers the visible bottom with it: that is the content moving, not the reader.
    @Test func theChatGettingShorterIsNotTheReaderLeaving() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1700, of: 1700))
        #expect(foot.pinned)
    }

    /// Dragging up from the foot leaves it; dragging back down to it (or the chat bringing them) returns.
    @Test func leavingAndComingBack() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1800))
        #expect(!foot.pinned)
        foot.scrolled(to: at(1800, of: 2600))
        #expect(!foot.pinned)
        foot.scrolled(to: at(2600, of: 2600))
        #expect(foot.pinned)
    }

    /// Found in review: a reader who flicks up a little to re-read, still inside the slack, has left: the next streamed line must not
    /// snap them back down.
    @Test func aSmallFlickUpInsideTheSlackLeavesTheFoot() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1990))
        #expect(foot.pinned)
        foot.scrolled(to: at(1950))
        #expect(!foot.pinned)
    }

    /// Having left inside the slack, they stay left while still, and while the reply grows under them; only coming back down re-pins.
    @Test func theSlackOnlyDecidesComingBackDown() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1950))
        foot.scrolled(to: at(1950))
        foot.scrolled(to: at(1950, of: 2030))
        #expect(!foot.pinned)
        foot.scrolled(to: at(1940, of: 2030))
        #expect(!foot.pinned)
        foot.scrolled(to: at(1975, of: 2030))
        #expect(foot.pinned)
    }

    /// Found in review: after a flick up, the layout settling by a fraction of a point (or any scroll the reader's finger did not make)
    /// is not the reader coming back; only a real move down of theirs is.
    @Test func aDownwardJitterInsideTheSlackDoesNotRePin() {
        var foot = atTheFoot()
        foot.scrolled(to: at(1950))
        foot.scrolled(to: at(1950.5))
        #expect(!foot.pinned)
        foot.scrolled(to: at(1951.5))
        #expect(!foot.pinned)
        // A move of 2 pt or more that is not the reader's (the chat settling) does not count either.
        foot.scrolled(to: at(1975), byReader: false)
        #expect(!foot.pinned)
        foot.scrolled(to: at(1985))
        #expect(foot.pinned)
    }

    /// The rubber band: pulled past the end and springing back is not leaving it.
    @Test func theRubberBandAtTheFootIsNotLeaving() {
        var foot = atTheFoot()
        foot.scrolled(to: at(2040))
        foot.scrolled(to: at(2015))
        foot.scrolled(to: at(2000))
        #expect(foot.pinned)
    }

    /// Found in review: the reader away from the foot sends a message with Reduce Motion on (no glide to mark the scroll as the chat's):
    /// where they were at the foot long ago is no anchor for the instant jump.
    @Test func anOwnSendFromAfarLeavesNoStaleAnchor() {
        var foot = atTheFoot()
        foot.scrolled(to: at(100))
        var arrivals = Arrivals()
        _ = arrivals.plan([said("b")])
        let follow = foot.arrived(arrivals.plan([said("b"), you("local-m-1", sending: true)]))
        #expect(follow == .glide)
        // The instant jump is seen first still at the old place, and must not read as the reader moving up from the old anchor.
        foot.scrolled(to: at(100, of: 2300))
        #expect(foot.pinned)
        foot.scrolled(to: at(2300, of: 2300))
        #expect(foot.pinned)
    }

    /// Found in review: a big catch-up (more rows than glide in) is not animated but its messages are still counted for a reader away.
    @Test func aBigCatchUpStillCountsTheMessagesForAReaderAway() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a")])
        let plan = arrivals.plan([you("a"), said("b"), said("c"), said("d"), said("e"), said("f"), said("g")])
        #expect(!plan.animate)
        #expect(plan.news == 6)
        var foot = atTheFoot()
        foot.scrolled(to: at(100))
        let follow = foot.arrived(plan)
        #expect(follow == .none)
        #expect(foot.unseen == 6)
    }

    /// Found by the lead: the pill's tap was a plain scroll, so while a reply streamed it landed on the old end and the reader, not having
    /// moved a finger down, stayed unpinned with the pill up. Tapping it pins at once, with nothing unseen.
    @Test func jumpingToTheLatestPinsAtOnceWithNothingUnseen() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a")])
        var foot = atTheFoot()
        foot.scrolled(to: at(100))
        _ = foot.arrived(arrivals.plan([you("a"), said("b")]))
        #expect(!foot.pinned)
        #expect(foot.unseen == 1)

        foot.jumped()
        #expect(foot.pinned)
        #expect(foot.unseen == 0)

        // The chat's glide starts from where the reader was (a long way up): the chat's own moves down, not the reader leaving.
        foot.scrolled(to: at(100, of: 2300), byChat: true, byReader: false)
        foot.scrolled(to: at(1200, of: 2300), byChat: true, byReader: false)
        #expect(foot.pinned)
        // The reply keeps growing under the glide, which lands on an end that has moved on; still pinned, nothing unseen.
        foot.scrolled(to: at(2300, of: 2380), byChat: true, byReader: false)
        #expect(foot.pinned)
        foot.scrolled(to: at(2380, of: 2380))
        #expect(foot.pinned)
        #expect(foot.unseen == 0)
    }

    /// Older rows paged in above are not news; only what came after the newest row the reader already had.
    @Test func olderRowsPagedInAboveAreNotNew() {
        var arrivals = Arrivals()
        _ = arrivals.plan([said("c")])
        let plan = arrivals.plan([said("a"), said("b"), said("c"), said("d")])
        #expect(plan.news == 1)
    }

    /// Growth that came while a finger was moving is followed once, when it lets go and the chat rests, if the reader is still pinned.
    @Test func growthDuringAFlingIsFollowedWhenItRests() {
        var growth = GrowthFollow()
        let still = growth.grew(pinned: true, fingerMoving: false)
        let flinging = growth.grew(pinned: true, fingerMoving: true)
        let restedOnce = growth.rested(pinned: true)
        let restedAgain = growth.rested(pinned: true)
        #expect(still)
        #expect(!flinging)
        #expect(restedOnce)
        #expect(!restedAgain)

        // They left before it rested: nothing to follow, and nothing kept for later.
        var left = GrowthFollow()
        _ = left.grew(pinned: true, fingerMoving: true)
        let leftAtRest = left.rested(pinned: false)
        let backAtRest = left.rested(pinned: true)
        #expect(!leftAtRest)
        #expect(!backAtRest)

        // Growth under someone not pinned is never kept for later.
        var away = GrowthFollow()
        let followedAway = away.grew(pinned: false, fingerMoving: false)
        let restedAway = away.rested(pinned: true)
        #expect(!followedAway)
        #expect(!restedAway)
    }

    /// Someone who left stays left while the chat grows under them.
    @Test func aReaderWhoLeftIsNotPulledBackByGrowth() {
        var foot = atTheFoot()
        foot.scrolled(to: at(900))
        foot.scrolled(to: at(900, of: 2500))
        #expect(!foot.pinned)
        #expect(!Foot.followsGrowth(pinned: foot.pinned, fingerMoving: false))
    }

    /// Growth is followed while the reader is at the foot, also with a finger resting there; not while a finger drags or flings.
    @Test func growthIsFollowedUnlessAFingerIsMoving() {
        #expect(Foot.followsGrowth(pinned: true, fingerMoving: false))
        #expect(!Foot.followsGrowth(pinned: true, fingerMoving: true))
        #expect(!Foot.followsGrowth(pinned: false, fingerMoving: false))
    }

    /// "N new" counts what a reader would call a message: their own and Claude's replies, not steps, cards, turns or days.
    @Test func onlyMessagesCountAsNew() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a")])
        let plan = arrivals.plan([you("a"), .day(key: "d", label: "Today"), prompt("p1", .open), said("b")])
        #expect(plan.added.count == 3)
        #expect(plan.news == 1)

        var foot = atTheFoot()
        foot.scrolled(to: at(100))
        let follow = foot.arrived(plan)
        #expect(follow == .none)
        #expect(foot.unseen == 1)
    }

    /// A reader at the foot is carried along by a new row; their own message carries them from anywhere; a change of shape
    /// (a reply growing chips) is followed by staying pinned, not by a scroll of its own.
    @Test func whatGlidesAndWhatJustStaysPinned() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a"), said("b")])
        let added = arrivals.plan([you("a"), said("b"), said("c")])

        var foot = atTheFoot()
        let carried = foot.arrived(added)
        #expect(carried == .glide)

        var shapeOnly = Arrivals()
        _ = shapeOnly.plan([said("b"), prompt("p1", .open)])
        let answered = shapeOnly.plan([said("b"), prompt("p1", .allowed)])
        var pinned = atTheFoot()
        let stayed = pinned.arrived(answered)
        #expect(stayed == .none)

        var away = atTheFoot()
        away.scrolled(to: at(100))
        var own = Arrivals()
        _ = own.plan([said("b")])
        let fromAfar = away.arrived(own.plan([said("b"), you("local-m-1", sending: true)]))
        #expect(fromAfar == .glide)
        #expect(away.pinned)
    }
}

@Suite("When a message's flight ends")
struct FlightWatchTests {
    /// Its row never came (the send was abandoned before it was drawn): the flight keeps waiting, and the timeout ends it.
    @Test func aRowNotYetThereWaits() {
        var watch = FlightWatch(row: "u-local-m-1")
        let ended = watch.ended(by: [said("b")])
        #expect(!ended)
    }

    @Test func aRowThatLandsKeepsFlying() {
        var watch = FlightWatch(row: "u-local-m-1")
        let landing = watch.ended(by: [said("b"), you("local-m-1", sending: true)])
        let landed = watch.ended(by: [said("b"), you("local-m-1")])
        #expect(!landing)
        #expect(!landed)
    }

    /// The local message was taken away again: there is nothing to land on, so the copy goes at once.
    @Test func aRowRemovedEndsIt() {
        var watch = FlightWatch(row: "u-local-m-1")
        _ = watch.ended(by: [said("b"), you("local-m-1", sending: true)])
        let gone = watch.ended(by: [said("b")])
        #expect(gone)
    }

    /// The send failed: its row turns into a failed one in place, and the copy goes at once.
    @Test func aRowThatFailedEndsIt() {
        var watch = FlightWatch(row: "u-local-m-1")
        _ = watch.ended(by: [said("b"), you("local-m-1", sending: true)])
        var failed = UserItem(id: "local-m-1", text: "x", at: nil, sentBy: nil)
        failed.failed = "no Mac"
        let ended = watch.ended(by: [said("b"), .user(failed, showTime: false)])
        #expect(ended)
    }
}

@Suite("The glide to the foot")
struct FootGlideTests {
    @Test func aStallSlowsItRatherThanSkippingIt() {
        var clock = GlideClock()
        let first = clock.tick(now: 100, next: 100.016)
        let afterStall = clock.tick(now: 100.3, next: 100.316)
        #expect(afterStall - first <= 1.0 / 30 + 0.0001)
    }

    /// A phone drawing three frames a second (a heavy chat while a reply streams) must not crawl there.
    @Test func onASlowScreenItStillLandsWithinASecond() {
        var clock = GlideClock()
        var now = 100.0
        while clock.tick(now: now, next: now + 0.35) < FootGlide.duration, now < 110 { now += 0.35 }
        #expect(now + 0.35 - 100 <= 1.1)
    }

    @Test func aShortWayIsGlidedWhole() {
        let glide = FootGlide(distance: 600, screen: 800)
        #expect(glide.remaining(after: 0) == 600)
        #expect(glide.remaining(after: FootGlide.duration) == 0)
        #expect(glide.remaining(after: FootGlide.duration + 1) == 0)
    }

    /// From very far up, a spring over tens of thousands of points is a blur that reads as a jump: it starts near the foot instead.
    @Test func fromFarUpItStartsAScreenOrTwoFromTheFoot() {
        let glide = FootGlide(distance: 37_800, screen: 800)
        #expect(glide.remaining(after: 0) == 800 * FootGlide.reach)
        #expect(FootGlide.reach >= 1 && FootGlide.reach <= 2)
    }

    @Test func nothingToGoIsNothingToDo() {
        #expect(FootGlide(distance: -40, screen: 800).remaining(after: 0) == 0)
        #expect(FootGlide(distance: 0, screen: 800).remaining(after: 0.1) == 0)
    }

    @Test func itIsQuickToStartSoftToLandAndNeverOvershoots() {
        #expect(FootGlide.duration >= 0.35 && FootGlide.duration <= 0.45)
        let glide = FootGlide(distance: 1000, screen: 800)
        let frames = stride(from: 0, through: FootGlide.duration, by: 1.0 / 60).map(glide.remaining)
        #expect(zip(frames, frames.dropFirst()).allSatisfy { $1 < $0 })
        #expect(frames.allSatisfy { $0 >= 0 })
        #expect(glide.remaining(after: FootGlide.duration / 4) < 500)
        #expect(glide.remaining(after: FootGlide.duration * 0.9) < 5)
    }

    /// Whether each frame of a finger takes the glide, the finger having been down (or not) when it set off.
    private func takes(downAtStart: Bool, _ frames: [(down: Bool, dragging: Bool)]) -> [Bool] {
        var finger = GlideFinger(down: downAtStart)
        return frames.map { finger.takes(down: $0.down, dragging: $0.dragging) }
    }

    /// The reader waiting at the foot with a finger resting there, when a new row comes: the chat still goes to it.
    @Test func aFingerRestingSinceBeforeTheGlideDoesNotStopIt() {
        #expect(takes(downAtStart: true, [(true, false), (true, false), (true, true)]) == [false, false, true])
    }

    @Test func aFingerThatComesDownOrDragsDuringTheGlideTakesIt() {
        #expect(takes(downAtStart: false, [(false, false), (true, false)]) == [false, true])
        // Lifted and put back is a finger coming down, too.
        #expect(takes(downAtStart: true, [(false, false), (true, false)]) == [false, true])
    }

    /// Caught midway and never dragged, the reader has not left: no button, and the chat goes to the foot once the finger lifts.
    @Test func takingTheGlideAloneIsNotLeavingTheFoot() {
        var foot = FootState()
        foot.jumped()
        foot.scrolled(to: .init(maxY: 1500, end: 2400), byChat: true)
        var growth = GrowthFollow()
        _ = growth.grew(pinned: foot.pinned, fingerMoving: true)
        #expect(foot.pinned)
        let follows = growth.rested(pinned: foot.pinned)
        #expect(follows)
    }

    /// Dragged away after taking it, the reader has left and is left there.
    @Test func draggingAwayAfterTakingTheGlideLeavesTheFoot() {
        var foot = FootState()
        foot.jumped()
        foot.scrolled(to: .init(maxY: 1500, end: 2400), byChat: true)
        var growth = GrowthFollow()
        _ = growth.grew(pinned: foot.pinned, fingerMoving: true)
        foot.scrolled(to: .init(maxY: 1400, end: 2400))
        #expect(!foot.pinned)
        let follows = growth.rested(pinned: foot.pinned)
        #expect(!follows)
    }
}
