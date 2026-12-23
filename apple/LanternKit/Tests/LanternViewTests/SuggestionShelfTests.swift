import LanternView
import Testing

private func s(_ id: String) -> SuggestedThread { SuggestedThread(id: id, name: id, why: "") }
private let (a, b, c) = (s("s1"), s("s2"), s("s3"))

private func seen(_ shelf: SuggestionShelf) -> [String] { shelf.rows.map { "\($0.id):\($0.phase)" } }

@Suite("The rows of the suggested threads")
struct SuggestionShelfTests {
    @Test func holdsThePressedRowWhenTheListDropsItBeforeTheMacReplies() {
        var shelf = SuggestionShelf([a, b])
        _ = shelf.press("s1", .start)
        shelf.listed([b])
        #expect(seen(shelf) == ["s1:pressed", "s2:resting"])
        shelf.answered("s1")
        #expect(seen(shelf) == ["s1:started", "s2:resting"])
        shelf.finish("s1")
        #expect(seen(shelf) == ["s2:resting"])
    }

    @Test func letsADismissedRowGoAtTheMacsYesWithNoTick() {
        var shelf = SuggestionShelf([a, b])
        _ = shelf.press("s1", .dismiss)
        shelf.answered("s1")
        #expect(seen(shelf) == ["s2:resting"])
    }

    @Test func doesNotBringAnAnsweredRowBackWhileTheListStillCarriesIt() {
        var shelf = SuggestionShelf([a, b])
        _ = shelf.press("s1", .dismiss)
        shelf.answered("s1")
        shelf.listed([a, b])
        #expect(seen(shelf) == ["s2:resting"])
        // Once the list has dropped it, the same id is a new suggestion (the Mac counts from 1 again when it restarts).
        shelf.listed([b])
        shelf.listed([b, a])
        #expect(seen(shelf) == ["s2:resting", "s1:resting"])
    }

    @Test func takesOnePressAtATime() {
        var shelf = SuggestionShelf([a, b])
        let taken = [shelf.press("s1", .start), shelf.press("s2", .dismiss), shelf.press("s1", .start)]
        #expect(taken == [true, false, false])
        #expect(seen(shelf) == ["s1:pressed", "s2:resting"])
    }

    @Test func putsARefusedRowBackWhereItWasThoughTheMacListsItFirstAgain() {
        var shelf = SuggestionShelf([a, b, c])
        _ = shelf.press("s2", .start)
        shelf.listed([a, c])
        shelf.refused("s2")
        shelf.listed([b, a, c])
        #expect(seen(shelf) == ["s1:resting", "s2:resting", "s3:resting"])
        #expect(shelf.rows[1].choice == nil)
    }

    @Test func dropsARowAnsweredSomewhereElse() {
        var shelf = SuggestionShelf([a, b])
        shelf.listed([b])
        #expect(seen(shelf) == ["s2:resting"])
    }

    @Test func letsARefusedRowGoAfterAWhileWhenTheListNeverHasItAgain() {
        var shelf = SuggestionShelf([a])
        _ = shelf.press("s1", .start)
        shelf.listed([])
        shelf.refused("s1")
        #expect(seen(shelf) == ["s1:resting"])
        var kept = shelf
        kept.lapse("s1", [a])
        #expect(seen(kept) == ["s1:resting"])
        shelf.lapse("s1", [])
        #expect(seen(shelf) == [])
    }

    @Test func addsWhatArrivesAtTheEnd() {
        var shelf = SuggestionShelf()
        shelf.listed([a])
        shelf.listed([a, b])
        #expect(seen(shelf) == ["s1:resting", "s2:resting"])
    }
}
