import Testing
@testable import LanternView

/// What Lantern says over a view: its own word first, so a view that runs script can't pass for a card of Lantern's.
@Suite("A view's caption")
struct WidgetCaptionTests {
    @Test func namesAViewThatRunsScriptWhateverItsTitle() {
        #expect(WidgetCaption(title: "", runs: true).words == ["Live view"])
        #expect(WidgetCaption(title: "Needs you", runs: true).words == ["Live view", "Needs you"])
        #expect(WidgetCaption(title: "", runs: true).spoken == "Live view")
        #expect(WidgetCaption(title: "Needs you", runs: true).spoken == "Live view, Needs you")
    }

    // A view with its script off says what it did before.
    @Test func leavesAStillViewWithItsTitle() {
        #expect(WidgetCaption(title: "", runs: false).words == [])
        #expect(WidgetCaption(title: "Tasks", runs: false).words == ["Tasks"])
        #expect(WidgetCaption(title: "", runs: false).spoken == "Widget")
        #expect(WidgetCaption(title: "Tasks", runs: false).spoken == "Widget, Tasks")
    }
}
