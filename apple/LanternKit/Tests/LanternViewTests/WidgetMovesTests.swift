import Testing
@testable import LanternView

/// What a person did in a widget, kept so it can be done again to a page drawn afresh.
@Suite("A widget's moves")
struct WidgetMovesTests {
    private func set(_ path: [Int], _ value: String) -> WidgetMove { WidgetMove(path: path, kind: .set, value: value) }
    private func press(_ path: [Int]) -> WidgetMove { WidgetMove(path: path, kind: .press, value: "") }

    @Test func keepsOnlyWhereASliderCameToRest() {
        var moves = WidgetMoves()
        for value in ["3", "4", "5"] { moves.add(set([1], value)) }
        #expect(moves.all == [set([1], "5")])
    }

    // Each press of "Next" is a step on: they are all done again.
    @Test func keepsEveryPress() {
        var moves = WidgetMoves()
        moves.add(press([2, 0]))
        moves.add(press([2, 0]))
        #expect(moves.all.count == 2)
    }

    @Test func keepsTheOrderOfWhatWasDoneBetween() {
        var moves = WidgetMoves()
        moves.add(set([1], "3"))
        moves.add(press([2]))
        moves.add(set([1], "4"))
        #expect(moves.all == [set([1], "3"), press([2]), set([1], "4")])
    }

    /// Doing again all but the first would show what was never there: past its most, nothing is kept, then or after.
    @Test func keepsNothingOnceOneWouldBeLost() {
        var moves = WidgetMoves()
        for n in 0 ..< WidgetMoves.most { moves.add(press([n])) }
        #expect(moves.all.count == WidgetMoves.most && !moves.lost)
        moves.add(press([0]))
        #expect(moves.all.isEmpty && moves.lost)
        moves.add(press([0]))
        #expect(moves.all.isEmpty)
    }

    @Test func keepsNothingAfterOneThatCouldNotBeKept() {
        var moves = WidgetMoves()
        moves.add(set([1], "3"))
        moves.lose()
        moves.add(set([1], "4"))
        #expect(moves.all.isEmpty && moves.lost)
    }

    // What the box's script posts.
    @Test func readsAMoveAsTheBoxPostsIt() {
        #expect(WidgetMove(posted: ["path": [0, 2], "kind": "check", "value": "1"]) == WidgetMove(path: [0, 2], kind: .check, value: "1"))
        #expect(WidgetMove(posted: ["path": [0], "kind": "press"]) == press([0]))
    }

    @Test(arguments: [
        ["kind": "set", "value": "1"],
        ["path": [0], "kind": "open"],
        ["path": [-1], "kind": "press"],
        ["path": Array(repeating: 0, count: 65), "kind": "press"],
        ["path": [0], "kind": "set", "value": String(repeating: "x", count: 501)],
    ] as [[String: any Sendable]])
    func refusesWhatIsNotAMove(_ posted: [String: any Sendable]) {
        #expect(WidgetMove(posted: posted) == nil)
    }
}
