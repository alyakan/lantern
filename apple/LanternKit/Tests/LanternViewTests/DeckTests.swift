import Foundation
import LanternProtocol
import LanternSync
import Testing
@testable import LanternView

// src/lib/deck.test.ts, ported: the phone reads a deck and writes its answers exactly as the Mac does.

private let plan = """
# Plan deck — Phone reconnect after sleep
A short lead-in.
## Card 1 — Socket keeps its pairing
Reopening a socket reuses the pairing.
Files: `mobile/src/link/socket.ts:40`, `mobile/src/link/pairing.ts`
```ts
reopen({ keepPairing: true })
## not a card, inside a fence
```
### Why
A fresh pairing would mean scanning the code again.
## Card 2 — Check the link on wake (changed)
Ping the Mac when the app wakes.
### Why
A ping tells a live socket from a dead one.
## Check 1 — What does the phone do when the ping fails?
A. Waits for the keep-alive timer
B. Opens a fresh socket, same pairing (right)
C) Asks you to pair again
### Why
The pairing is kept.
"""

private func said(_ id: String, _ text: String, streaming: Bool = false) -> Item {
    .assistant(AssistantItem(id: id, text: text, streaming: streaming))
}

private func you(_ id: String, _ text: String) -> Item {
    .user(UserItem(id: id, text: text, at: nil, sentBy: nil))
}

@Suite struct ReadingADeck {
    @Test func readsTheHeadingCardsFrontsBacksAndACheck() throws {
        let deck = try #require(readDeck(plan))
        #expect(deck.name == "Plan")
        #expect(deck.title == "Phone reconnect after sleep")
        #expect(deck.lead == "A short lead-in.")
        #expect(deck.cards.map(\.key) == ["card-1", "card-2", "check-1"])
        let one = deck.cards[0]
        #expect(one.title == "Socket keeps its pairing")
        #expect(one.gist == "Reopening a socket reuses the pairing.")
        #expect(one.files == ["mobile/src/link/socket.ts:40", "mobile/src/link/pairing.ts"])
        #expect(one.back == "A fresh pairing would mean scanning the code again.")
        #expect(one.front.contains("## not a card, inside a fence"))
        #expect(!one.changed)
        #expect(deck.cards[1].title == "Check the link on wake")
        #expect(deck.cards[1].changed)
        #expect(deck.cards[1].front == "")
        #expect(deck.cards[2].answers == [
            CheckAnswer(letter: "A", text: "Waits for the keep-alive timer", right: false),
            CheckAnswer(letter: "B", text: "Opens a fresh socket, same pairing", right: true),
            CheckAnswer(letter: "C", text: "Asks you to pair again", right: false),
        ])
        #expect(deck.cards[2].gist == "")
    }

    @Test func readsSeverityAndCoversInAnyCaseWithBoldLabels() throws {
        let deck = try #require(readDeck("# findings deck: Fix the wake ping\n## Card 2 — Ping never times out\nThe timeout is never armed.\n**Severity:** Should-fix\nFiles: `mobile/src/link/socket.ts:41`\n### Why\nIt hangs.\n## Card 3 — Gateway\nOne stream per Mac.\nCovers: gateway, hub"))
        #expect(deck.name == "Findings")
        #expect(deck.cards[0].severity == .shouldFix)
        #expect(deck.cards[0].files == ["mobile/src/link/socket.ts:41"])
        #expect(deck.cards[1].severity == nil)
        #expect(deck.cards[1].covers == ["gateway", "hub"])
    }

    @Test func isNotADeckWithoutItsHeading() {
        #expect(readDeck("## Card 1 — no deck") == nil)
        #expect(deckHeading("# Step 2 of 4 — Bump the version") == nil)
        #expect(deckHeading("# Built deck — Step 2 of 6, Retry with a backoff")?.title == "Step 2 of 6, Retry with a backoff")
        #expect(readPage("# Fix deck — The timeout") == nil)
    }
}

@Suite struct AnsweringADeck {
    let deck = readDeck(plan)!

    @Test func sendsALinePerCardAndHowToBuildAndReadsItBack() {
        let marks: Marks = ["card-1": .got, "card-2": .got, "check-1": .pick("C")]
        #expect(allMarked(deck, marks))
        let text = deckAnswers(deck, marks, pace: .each, note: "Thanks.")
        #expect(text == "Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Got it.\nCheck 1: picked C (wrong).\nThen: lock the plan and build, a card after each step.\n\nThanks.")
        #expect(isDeckAnswers(text))
        #expect(marksFromAnswers(text) == marks)
    }

    @Test func asksForAChangeOnOneLineAndSaysNothingOfBuilding() {
        let marks: Marks = ["card-1": .got, "card-2": .change("Also cover\na Mac that sleeps.")]
        #expect(!allMarked(deck, marks))
        #expect(changesOf(deck, marks).map(\.n) == [2])
        let text = deckAnswers(deck, marks)
        #expect(text == "Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Change: Also cover a Mac that sleeps.")
        #expect(marksFromAnswers(text)["card-2"] == .change("Also cover a Mac that sleeps"))
        let t = tally(deck, marks)
        #expect(t.got == 1 && t.change == 1 && t.marked == 2 && t.total == 3)
    }

    @Test func listsTheOtherCardsBesideTheOneOnShow() throws {
        #expect(otherCardsOf(deck, at: 1) == [0, 2])
        #expect(otherCardsOf(deck, at: 0) == [1, 2])
        #expect(otherCardsOf(deck, at: 3) == [0, 1, 2])
        let one = try #require(readDeck("# Plan deck — Small\n## Card 1 — Only\nJust this."))
        #expect(otherCardsOf(one, at: 0) == [])
    }

    @Test func agreesAndRejectsFindings() {
        #expect(marksFromAnswers("Deck answers — Findings deck\nCard 1: Got it.\nCard 2: Agree.\nCard 3: Reject.") == ["card-1": .got, "card-2": .agree, "card-3": .reject])
    }

    @Test func asksAboutOneCard() {
        let text = askText(deck.cards[1], " What if the Mac sleeps too? ")
        #expect(text == "About card 2 — Check the link on wake: What if the Mac sleeps too?")
        #expect(askedAbout(text)?.key == "card-2")
        #expect(askedAbout(text)?.question == "What if the Mac sleeps too?")
        #expect(askedAbout("About check 1 — x: why B?")?.key == "check-1")
        #expect(askedAbout("What about card 2?") == nil)
    }
}

@Suite struct ADeckInAChat {
    @Test func isOneRowThatKeepsItsQuestionsAndIsLiveUntilSent() {
        let items = [you("u1", "Reconnect after sleep"), said("a1", plan), you("u2", "About card 1 — Socket keeps its pairing: Why?"), said("a2", "Scanning again is slow.")]
        let rows = timeline(items)
        guard case let .deck(row)? = rows.first(where: { $0.kind == .deck }) else { Issue.record("no deck row"); return }
        #expect(row.state.live)
        #expect(row.state.sent == nil)
        #expect(row.state.asks["card-1"]?.first?.answer == "Scanning again is slow.")
    }

    @Test func aSentDeckShowsItsMarksAndARewriteCarriesTheUnchangedOnes() {
        let answers = "Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Change: Also cover a Mac that sleeps.\nCheck 1: picked B (right)."
        let items = [you("u1", "Go"), said("a1", plan.replacingOccurrences(of: " (changed)", with: "")), you("u2", answers), said("a2", plan)]
        let decks = timeline(items).compactMap { if case let .deck(d) = $0 { d } else { nil } }
        #expect(decks.count == 2)
        #expect(!decks[0].state.live)
        #expect(decks[0].state.sent?["card-2"] == .change("Also cover a Mac that sleeps"))
        #expect(decks[1].state.live)
        #expect(decks[1].state.carried == ["card-1": .got, "check-1": .pick("B")])
    }
}
