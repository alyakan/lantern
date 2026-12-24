import LanternView
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A step's two buttons share a line while each label fits on one, and go one under the other when it wouldn't: side by side
/// at very large text, "Commit, next" broke inside a word.
@MainActor
@Suite("A step's buttons")
struct PageButtonsTests {
    /// The card's inside on an iPhone SE, and on a large iPhone.
    nonisolated private static let widths: [CGFloat] = [311, 376]

    private let step = readPage("# Step 1 of 2 — The rows")!.actions

    private func size(_ actions: [PageAction], in proposal: CGSize, at type: DynamicTypeSize) -> CGSize {
        let host = UIHostingController(rootView: PageButtons(actions: actions, tap: { _ in }).environment(\.dynamicTypeSize, type))
        return host.sizeThatFits(in: proposal)
    }

    private func height(_ actions: [PageAction], width: CGFloat, size type: DynamicTypeSize) -> CGFloat {
        size(actions, in: CGSize(width: width, height: 4000), at: type).height
    }

    @Test(arguments: widths)
    func shareALineAtTheOrdinarySize(width: CGFloat) {
        #expect(abs(height(step, width: width, size: .large) - height([step[0]], width: width, size: .large)) <= 1)
    }

    @Test(arguments: widths, [DynamicTypeSize.accessibility1, .accessibility3, .accessibility5])
    func goOneUnderTheOtherWhenALabelWouldWrap(width: CGFloat, size: DynamicTypeSize) {
        // Each as tall as it is with the whole width to itself, and the gap between.
        let apart = height([step[0]], width: width, size: size) + 10 + height([step[1]], width: width, size: size)
        #expect(abs(height(step, width: width, size: size) - apart) <= 1)
    }

    /// Stacked, a label may take two lines, but between its words.
    @Test(arguments: ["Don't commit", "Commit, next", "Not now", "Start Debug", "Start Design", "Review the changes", "Start something new", "Next"])
    func neverBreaksAWord(label: String) {
        for word in label.split(separator: " ") {
            let alone = [PageAction(label: String(word), reply: "x", primary: true)]
            // Its height on one line, however much room there is.
            let line = size(alone, in: CGSize(width: 4000, height: 4000), at: .accessibility5).height
            let onAnSE = size(alone, in: CGSize(width: Self.widths[0], height: 4000), at: .accessibility5).height
            #expect(abs(line - onAnSE) <= 1, "\(word) takes more than one line")
        }
    }
}

/// The end of a build offers what the phone can do by itself. Each button does it, and one with nowhere to go isn't there.
@MainActor
@Suite("A finished build's buttons")
struct PageGoTests {
    private let done = readPage("# Done — The chats list")!.actions
    private let step = readPage("# Step 1 of 2 — The rows")!.actions

    @Test func openTheChangesAndNewChat() {
        var opened: [String] = []
        var chat = ChatActions()
        chat.send = { opened.append($0) }
        chat.changes = { opened.append("changes") }
        chat.newChat = { opened.append("new chat") }
        for action in chat.offered(done) { chat.press(action) }
        #expect(opened == ["changes", "new chat"])
    }

    @Test func leaveOutWhatThereIsNoWayTo() {
        var chat = ChatActions()
        chat.changes = {}
        #expect(chat.offered(done).map(\.label) == ["Review the changes"])
        #expect(ChatActions().offered(done).isEmpty)
        // A reply needs no way anywhere.
        #expect(ChatActions().offered(step) == step)
    }
}
