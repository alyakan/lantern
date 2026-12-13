import LanternSync
import Testing
@testable import LanternView

// ChatScreen.tsx's page hold, ported: a chat that comes in pages is drawn once, when it is whole.

private func said(_ id: String) -> Item { .assistant(AssistantItem(id: id, text: id, streaming: false)) }
private func mine(_ id: String, sending: Bool = false) -> Item {
    var u = UserItem(id: id, text: id, at: nil, sentBy: nil)
    u.sending = sending
    return .user(u)
}
private func view(_ items: [Item], resetting: Bool) -> ChatView {
    var v = ChatView()
    v.items = items
    v.resetting = resetting
    v.loaded = true
    return v
}

@Suite("A chat that comes in pages")
struct PageHoldTests {
    /// While the pages come, what was shown stays (nothing, the first time), and the chat is drawn once, whole.
    @Test func isDrawnOnceWhenWhole() {
        var hold = PageHold()
        #expect(hold.items(view([said("c")], resetting: true), now: 0).isEmpty)
        #expect(hold.items(view([said("b"), said("c")], resetting: true), now: 100).isEmpty)
        #expect(hold.items(view([said("a"), said("b"), said("c")], resetting: false), now: 200) == [said("a"), said("b"), said("c")])
    }

    /// A chat caught up on after a time away isn't cut back to its oldest page while the new pages come.
    @Test func keepsWhatWasShownWhileCatchingUp() {
        var hold = PageHold()
        _ = hold.items(view([said("a"), said("b")], resetting: false), now: 0)
        #expect(hold.items(view([said("x")], resetting: true), now: 100) == [said("a"), said("b")])
        #expect(hold.items(view([said("a"), said("b"), said("x")], resetting: false), now: 200) == [said("a"), said("b"), said("x")])
    }

    /// What you send while it loads shows at once, after what is held.
    @Test func showsYourOwnMessagesAtOnce() {
        var hold = PageHold()
        _ = hold.items(view([said("a")], resetting: false), now: 0)
        #expect(hold.items(view([said("x"), mine("m", sending: true)], resetting: true), now: 100) == [said("a"), mine("m", sending: true)])
    }

    /// Pages that stop coming don't hold the chat back for ever: after a while with no new page, what came is drawn.
    @Test func drawsWhatCameWhenThePagesStall() {
        var hold = PageHold()
        let partial = view([said("b"), said("c")], resetting: true)
        #expect(hold.items(partial, now: 0).isEmpty)
        #expect(hold.items(partial, now: PageHold.stallMs - 1).isEmpty)
        #expect(hold.items(partial, now: PageHold.stallMs) == [said("b"), said("c")])
        // The next page holds it again, from there.
        #expect(hold.items(view([said("a"), said("b"), said("c")], resetting: true), now: PageHold.stallMs + 10) == [said("b"), said("c")])
    }

    @Test func saysWhenItIsHolding() {
        var hold = PageHold()
        _ = hold.items(view([said("c")], resetting: true), now: 0)
        #expect(hold.holding)
        _ = hold.items(view([said("c")], resetting: false), now: 10)
        #expect(!hold.holding)
    }
}
