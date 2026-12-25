import LanternProtocol
import LanternSync
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// The phone turned while a chat is on screen. iOS can't be asked for a keyboard in the wrong place, so this checks what is done
/// about it: the keyboard is put away and brought back to the same words, one that was down stays down, and a reader at the foot
/// of the chat is taken back to it.
@MainActor
@Suite("A chat on a turned phone", .serialized)
struct TurnedPhoneTests {
    private static let words = "and release it to TestFlight tonight"

    private func chat(asking: Bool) -> ChatView {
        var view = ChatView()
        view.loaded = true
        for n in 1 ... 20 {
            view.items.append(.assistant(AssistantItem(id: "a\(n)", text: "Answer number \(n): the rows are grouped by project, newest first.", streaming: false)))
        }
        if asking {
            view.items.append(.prompt(PromptItem(id: "q", toolName: "AskUserQuestion", input: .object(["questions": .array([.object([
                "question": .string("How should the rows be grouped?"), "header": .string("Rows"), "multiSelect": .bool(false),
                "options": .array([.object(["label": .string("By project"), "description": .string("One section for each folder.")])]),
            ])])]), state: .open, by: nil)))
        }
        return view
    }

    private func shown(asking: Bool = false) async throws -> UIWindow {
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(chat(asking: asking), for: "a")
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.traitOverrides.verticalSizeClass = .regular
        window.rootViewController = UIHostingController(rootView: ChatStack(root: "a", threads: [], startNew: { _ in }, switchTo: { _ in })
            .themed().environment(model).environment(PushCenter()))
        window.makeKeyAndVisible()
        try await Task.sleep(for: .milliseconds(1200))
        return window
    }

    private func close(_ window: UIWindow) {
        window.endEditing(true)
        window.isHidden = true
        window.rootViewController = nil
    }

    private func turn(_ window: UIWindow, onItsSide: Bool) {
        window.traitOverrides.verticalSizeClass = onItsSide ? .compact : .regular
    }

    private func views<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        (view as? T).map { [$0] } ?? [] + view.subviews.flatMap { views(type, in: $0) }
    }

    /// Waits for `what`, a few seconds at most.
    private func wait(for what: () -> Bool) async throws -> Bool {
        for _ in 0 ..< 200 {
            if what() { return true }
            try await Task.sleep(for: .milliseconds(20))
        }
        return false
    }

    private func typed(in window: UIWindow) async throws -> UITextView {
        let field = try #require(views(UITextView.self, in: window).first { $0.isEditable })
        #expect(field.becomeFirstResponder())
        try await Task.sleep(for: .milliseconds(600))
        field.insertText(Self.words)
        try await Task.sleep(for: .milliseconds(300))
        field.selectedRange = NSRange(location: 11, length: 0)
        try await Task.sleep(for: .milliseconds(300))
        return field
    }

    @Test(arguments: [false, true])
    func theKeyboardIsPutAwayAndBroughtBackToTheSameWords(asking: Bool) async throws {
        let window = try await shown(asking: asking)
        defer { close(window) }
        let field = try await typed(in: window)

        turn(window, onItsSide: true)
        #expect(try await wait { !field.isFirstResponder }, "the keyboard was not put away for the turn")
        // Turned again before it is back: it still comes back, once.
        turn(window, onItsSide: false)
        #expect(try await wait { field.isFirstResponder }, "the keyboard did not come back")
        try await Task.sleep(for: .milliseconds(700))
        #expect(field.isFirstResponder)
        #expect(field.text == Self.words)
        #expect(field.selectedRange == NSRange(location: 11, length: 0))
    }

    @Test(arguments: [false, true])
    func aKeyboardThatWasDownStaysDown(asking: Bool) async throws {
        let window = try await shown(asking: asking)
        defer { close(window) }
        turn(window, onItsSide: true)
        try await Task.sleep(for: .milliseconds(900))
        turn(window, onItsSide: false)
        try await Task.sleep(for: .milliseconds(900))
        #expect(views(UITextView.self, in: window).allSatisfy { !$0.isFirstResponder })
    }

    /// The chat's own list, and where its foot is.
    private func list(in window: UIWindow) throws -> UIScrollView {
        try #require(views(UIScrollView.self, in: window).filter { !($0 is UITextView) }.max { $0.contentSize.height < $1.contentSize.height })
    }

    private func foot(_ list: UIScrollView) -> CGFloat {
        list.contentSize.height - list.bounds.height + list.adjustedContentInset.bottom
    }

    @Test func aReaderAtTheFootIsTakenBackToIt() async throws {
        let window = try await shown()
        defer { close(window) }
        let list = try list(in: window)
        list.setContentOffset(CGPoint(x: 0, y: foot(list)), animated: false)
        try await Task.sleep(for: .milliseconds(600))
        turn(window, onItsSide: true)
        try await Task.sleep(for: .milliseconds(100))
        // Stands in for what a turn and its keyboard do to where the chat is.
        list.setContentOffset(CGPoint(x: 0, y: foot(list) - 300), animated: false)
        #expect(try await wait { abs(list.contentOffset.y - foot(list)) < 2 }, "left at \(list.contentOffset.y), foot \(foot(list))")
    }

    /// A finger can't be put on the list from a test, so the tracker is told what the scroll view reports for one.
    @Test(arguments: [false, true])
    func aReaderWhoScrollsAsTheyTurnIsNotPulledBack(drags: Bool) async throws {
        let tracker = FootTracker()
        var returns = 0
        tracker.turned { returns += 1 }
        if drags {
            // A flick up and let go, all before the turn is over.
            for phase in [ScrollPhase.tracking, .interacting, .decelerating, .idle] { tracker.moved(to: phase) }
        }
        try await Task.sleep(for: .milliseconds(1400))
        #expect(returns == (drags ? 0 : 1))
    }

    @Test func aReaderFurtherUpIsLeftThere() async throws {
        let window = try await shown()
        defer { close(window) }
        let list = try list(in: window)
        list.setContentOffset(CGPoint(x: 0, y: foot(list)), animated: false)
        try await Task.sleep(for: .milliseconds(600))
        list.setContentOffset(CGPoint(x: 0, y: foot(list) - 300), animated: false)
        try await Task.sleep(for: .milliseconds(600))
        let was = list.contentOffset.y
        turn(window, onItsSide: true)
        try await Task.sleep(for: .milliseconds(1600))
        #expect(abs(list.contentOffset.y - was) < 2)
    }
}
