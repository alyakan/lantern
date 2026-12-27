import LanternView
import Testing

@Suite("Which widgets are live")
struct LiveWidgetsTests {
    private func live(_ limit: Int, _ moves: (inout LiveWidgets) -> Void) -> [String] {
        var widgets = LiveWidgets(limit: limit)
        moves(&widgets)
        return widgets.live
    }

    @Test func theLatestToComeOnScreenAreLive() {
        #expect(live(2) { $0.appeared("a") } == ["a"])
        #expect(live(2) { $0.appeared("a"); $0.appeared("b"); $0.appeared("c") } == ["c", "b"])
    }

    /// One scrolled away keeps what was done in it while there is room, and gives way to one that is on screen.
    @Test func oneScrolledAwayStaysWhileThereIsRoom() {
        #expect(live(2) { $0.appeared("a"); $0.left("a") } == ["a"])
        #expect(live(2) { $0.appeared("a"); $0.appeared("b"); $0.left("b"); $0.appeared("c") } == ["c", "a"])
    }

    @Test func oneIsOnScreenWhileAnyViewOfItIs() {
        var widgets = LiveWidgets(limit: 2)
        #expect(!widgets.shows("a"))
        widgets.appeared("a", by: "chat")
        widgets.appeared("a", by: "page")
        widgets.left("a", by: "chat")
        #expect(widgets.shows("a"))
        widgets.left("a", by: "page")
        #expect(!widgets.shows("a"))
    }

    @Test func oneTouchedIsLiveAgain() {
        #expect(live(2) { $0.appeared("a"); $0.appeared("b"); $0.appeared("c"); $0.touched("a") } == ["a", "c"])
    }

    @Test func comingBackDoesNotCountTwice() {
        #expect(live(2) { $0.appeared("a"); $0.appeared("b"); $0.left("a"); $0.appeared("a") } == ["a", "b"])
    }

    /// A picture is megabytes, so of those that aren't live only the latest few keep theirs.
    @Test func onlyTheLatestFewThatAreNotLiveKeepAPicture() {
        var widgets = LiveWidgets(limit: 2)
        for key in ["a", "b", "c", "d", "e", "f"] {
            widgets.appeared(key)
            widgets.left(key)
        }
        #expect(widgets.live == ["f", "e"])
        #expect(widgets.pictured(most: 3) == ["d", "c", "b"])
        widgets.touched("a")
        #expect(widgets.live == ["a", "f"] && widgets.pictured(most: 3) == ["e", "d", "c"])
    }

    /// One on screen keeps its picture ahead of one scrolled away that came later.
    @Test func oneOnScreenKeepsItsPictureFirst() {
        var widgets = LiveWidgets(limit: 2)
        for key in ["a", "b", "c"] { widgets.appeared(key) }
        widgets.appeared("d")
        widgets.left("d")
        #expect(widgets.live == ["c", "b"])
        #expect(widgets.pictured(most: 1) == ["a"])
    }
    /// A widget can be in two views at once, the chat and a page over it, or a row and the one that takes its place, which
    /// come and go in either order: it is on screen while any of them says so.
    @Test func itIsOnScreenWhileAnyViewOfItIs() {
        var widgets = LiveWidgets(limit: 1)
        widgets.appeared("b", by: "row")
        widgets.left("b", by: "row")
        widgets.appeared("a", by: "old")
        widgets.appeared("a", by: "new")
        widgets.appeared("b", by: "other")
        widgets.left("b", by: "other")
        widgets.touched("b")
        widgets.left("a", by: "old")
        #expect(widgets.live == ["a"])
        widgets.left("a", by: "new")
        #expect(widgets.live == ["b"])
    }
}
