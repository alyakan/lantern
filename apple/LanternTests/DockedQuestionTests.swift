import LanternProtocol
import LanternSync
import LanternView
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A question docked where the message box was, answered in words: the field being typed in stays in sight, and Send with it
/// where they sit together, however little room the keyboard leaves the card.
@MainActor
@Suite("A docked question typed into")
struct DockedQuestionTests {
    private static let grouped = "How should the rows be grouped?"
    private static let row = "What should a row say?"

    private func question(_ words: String, options: Int) -> JSONValue {
        let all: [JSONValue] = [
            .object(["label": .string("By project"), "description": .string("One section for each folder.")]),
            .object(["label": .string("By time"), "description": .string("Newest first.")]),
        ]
        return .object(["question": .string(words), "header": .string("Rows"), "multiSelect": .bool(false), "options": .array(Array(all.prefix(options)))])
    }

    /// What shows once the field of one question has the keyboard: how far the card and the form inside it are scrolled, and
    /// how far each can go.
    private struct Shown {
        let seen: CGRect
        let field: CGRect
        let caret: CGRect
        let offset: CGFloat
        let end: CGFloat
        let formOffset: CGFloat
        let formEnd: CGFloat
    }

    /// The card with the field of question `typing` typed in (nil: none is), in the order it happens on a phone: the card has
    /// room for `room` points of itself when the field is tapped, and `left` once the keyboard is up. `before` is then typed,
    /// the cursor put `at` characters into it (nil: left at the end), and `typed` typed there.
    private func dock(
        _ questions: [JSONValue], typing: Int?, room: CGFloat = 600, left: CGFloat = 237, size: DynamicTypeSize = .large,
        before: String = "", at: Int? = nil, typed: String = ""
    ) async throws -> Shown {
        let item = PromptItem(id: "q", toolName: "AskUserQuestion", input: .object(["questions": .array(questions)]), state: .open, by: nil)
        let model = Fixture.chat.model(appVersion: "1")
        func view(room: CGFloat) -> AnyView {
            AnyView(VStack(spacing: 0) {
                Spacer(minLength: 0)
                DecisionDock(item: item, limit: room, answer: { _, _, _ in true }, details: {})
            }
            .environment(model)
            .environment(\.dynamicTypeSize, size))
        }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = UIHostingController(rootView: view(room: room))
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(600))
        // Editable: the question's own words are a text view too.
        let fields = all(UITextView.self, in: window).filter(\.isEditable).sorted { $0.convert($0.bounds, to: window).minY < $1.convert($1.bounds, to: window).minY }
        try #require(fields.count == questions.count)
        let field = fields[typing ?? 0]
        if typing != nil { #expect(field.becomeFirstResponder()) }
        try await Task.sleep(for: .milliseconds(600))
        host.rootView = view(room: left)
        try await Task.sleep(for: .milliseconds(1200))
        if !before.isEmpty {
            field.insertText(before)
            try await Task.sleep(for: .milliseconds(800))
        }
        if let at {
            field.selectedRange = NSRange(location: at, length: 0)
            try await Task.sleep(for: .milliseconds(400))
        }
        if !typed.isEmpty {
            field.insertText(typed)
            try await Task.sleep(for: .milliseconds(800))
        }
        // The first scroll view down the tree is the card's own, the form's is inside it (a field is one too). The card's runs
        // on under the keyboard, with an inset for what the keyboard covers: only what is inside the insets shows.
        let scrollers = all(UIScrollView.self, in: window).filter { !($0 is UITextView) }
        try #require(scrollers.count >= 2)
        let seen = scrollers.prefix(2).map { $0.convert($0.bounds.inset(by: $0.adjustedContentInset), to: window) }.reduce(window.bounds) { $0.intersection($1) }
        func offset(_ scroller: UIScrollView) -> CGFloat { scroller.contentOffset.y.rounded() }
        func end(_ scroller: UIScrollView) -> CGFloat { max(0, (scroller.contentSize.height + scroller.adjustedContentInset.bottom - scroller.bounds.height).rounded()) }
        let cursor = try #require(field.selectedTextRange).end
        return Shown(
            // A point to spare each way: the layout lands between pixels.
            seen: seen.insetBy(dx: -1, dy: -1), field: field.convert(field.bounds, to: window),
            caret: field.convert(field.caretRect(for: cursor), to: window),
            offset: offset(scrollers[0]), end: end(scrollers[0]), formOffset: offset(scrollers[1]), formEnd: end(scrollers[1]))
    }

    /// The field in sight, and the card and the form both at their feet, where Send is.
    private func expectFieldAndSend(_ shown: Shown) {
        #expect(shown.seen.contains(shown.field), "\(shown.field) in \(shown.seen)")
        #expect(abs(shown.offset - shown.end) <= 1, "card \(shown.offset) of \(shown.end)")
        #expect(abs(shown.formOffset - shown.formEnd) <= 1, "form \(shown.formOffset) of \(shown.formEnd)")
    }

    @Test(arguments: [DynamicTypeSize.large, .accessibility3])
    func showsTheFieldAndTheSendUnderIt(size: DynamicTypeSize) async throws {
        expectFieldAndSend(try await dock([question(Self.grouped, options: 2)], typing: 0, size: size))
    }

    @Test func showsTheFieldOfALaterQuestionWithTheSendUnderIt() async throws {
        expectFieldAndSend(try await dock([question(Self.grouped, options: 2), question(Self.row, options: 2)], typing: 1))
    }

    /// The first field is well above the card's foot: going there would put it out of sight again.
    @Test func showsTheFieldOfAnEarlierQuestion() async throws {
        let shown = try await dock([question(Self.grouped, options: 1), question(Self.row, options: 2)], typing: 0, left: 150)
        #expect(shown.seen.contains(shown.field), "\(shown.field) in \(shown.seen)")
    }

    @Test func keepsTheFootInViewAsLinesAreTyped() async throws {
        expectFieldAndSend(try await dock([question(Self.grouped, options: 2)], typing: 0, typed: "one\ntwo\nthree"))
    }

    /// At the top of a longer answer, at a size where all of it cannot show: the new line is where the cursor is.
    @Test func keepsTheCursorInSightAsALineGoesInAboveTheEnd() async throws {
        let shown = try await dock([question(Self.grouped, options: 2)], typing: 0, size: .accessibility5, before: "one\ntwo", at: 3, typed: "\n")
        #expect(shown.seen.contains(shown.caret), "\(shown.caret) in \(shown.seen)")
    }

    @Test func leavesTheCardAloneUntilSomethingIsTyped() async throws {
        let shown = try await dock([question(Self.grouped, options: 2)], typing: nil)
        #expect(shown.offset == 0)
        #expect(shown.formOffset == 0)
    }

    @Test func leavesACardThatFitsWhereItIs() async throws {
        let shown = try await dock([question(Self.grouped, options: 2)], typing: 0, left: 600)
        #expect(shown.offset == 0)
        #expect(shown.formOffset == 0)
        #expect(shown.seen.contains(shown.field), "\(shown.field) in \(shown.seen)")
    }

    /// Presses the card's button with this label, as VoiceOver would. Accessibility has to be on (`AccessibilityForTests`).
    private func press(_ label: String, in window: UIWindow, at place: SourceLocation = #_sourceLocation) throws {
        var others: [String] = []
        func find(_ node: NSObject) -> NSObject? {
            if node.accessibilityTraits.contains(.button), let name = node.accessibilityLabel {
                if name == label { return node }
                others.append(name)
            }
            var inside: [Any] = node.accessibilityElements ?? []
            if inside.isEmpty, let view = node as? UIView { inside = view.subviews }
            for case let child as NSObject in inside {
                if let found = find(child) { return found }
            }
            return nil
        }
        let state = AccessibilityForTests.isOn ? "on" : "off"
        let button = try #require(find(window), "No button “\(label)” to press. Buttons found: \(others). Accessibility is \(state).", sourceLocation: place)
        try #require(button.accessibilityActivate(), "The button “\(label)” was found but didn't take the press.", sourceLocation: place)
    }

    /// The reply's field is made anew after Back, and after the card is folded away and back: what is typed then goes after
    /// the words that were kept.
    @Test(arguments: [["Back", "Reply instead"], ["Make the decision small", "Show the decision again"]])
    func goesOnAtTheEndOfAReplyOpenedAgain(by presses: [String]) async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let item = PromptItem(id: "q", toolName: "Bash", input: .object(["command": .string("npm test")]), state: .open, by: nil)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: VStack(spacing: 0) {
            Spacer(minLength: 0)
            DecisionDock(item: item, limit: 600, answer: { _, _, _ in true }, details: {})
        }
        .environment(Fixture.chat.model(appVersion: "1")))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        func field() async throws -> UITextView {
            try await Task.sleep(for: .milliseconds(900))
            return try #require(all(UITextView.self, in: window).filter(\.isEditable).first)
        }
        try await Task.sleep(for: .milliseconds(600))
        try press("Reply instead", in: window)
        let first = try await field()
        #expect(first.becomeFirstResponder())
        first.insertText("run only the network tests")
        try await Task.sleep(for: .milliseconds(600))
        first.selectedRange = NSRange(location: 8, length: 0)
        try await Task.sleep(for: .milliseconds(600))
        for label in presses {
            try press(label, in: window)
            try await Task.sleep(for: .milliseconds(900))
        }
        let again = try await field()
        #expect(again.becomeFirstResponder())
        try await Task.sleep(for: .milliseconds(600))
        again.insertText(" now")
        #expect(again.text == "run only the network tests now")
    }

    /// In the reply itself: lines typed at its end keep the card at its foot, and one put in higher up leaves the cursor in sight.
    @Test func followsAReplyTypedAtItsEndAndNotOneChangedHigherUp() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let item = PromptItem(id: "q", toolName: "Bash", input: .object(["command": .string("npm test")]), state: .open, by: nil)
        let model = Fixture.chat.model(appVersion: "1")
        func view(room: CGFloat) -> AnyView {
            AnyView(VStack(spacing: 0) {
                Spacer(minLength: 0)
                DecisionDock(item: item, limit: room, answer: { _, _, _ in true }, details: {})
            }
            .environment(model)
            .environment(\.dynamicTypeSize, .accessibility5))
        }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = UIHostingController(rootView: view(room: 600))
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(600))
        try press("Reply instead", in: window)
        try await Task.sleep(for: .milliseconds(900))
        let field = try #require(all(UITextView.self, in: window).filter { $0.isEditable }.first)
        #expect(field.becomeFirstResponder())
        host.rootView = view(room: 237)
        try await Task.sleep(for: .milliseconds(1200))
        field.insertText("one\ntwo")
        try await Task.sleep(for: .milliseconds(800))
        let card = try #require(all(UIScrollView.self, in: window).first { !($0 is UITextView) })
        let end = card.contentSize.height + card.adjustedContentInset.bottom - card.bounds.height
        #expect(abs(card.contentOffset.y - end) <= 1, "card \(card.contentOffset.y) of \(end)")
        field.selectedRange = NSRange(location: 3, length: 0)
        try await Task.sleep(for: .milliseconds(400))
        field.insertText("\n")
        try await Task.sleep(for: .milliseconds(800))
        let seen = card.convert(card.bounds.inset(by: card.adjustedContentInset), to: window).intersection(window.bounds).insetBy(dx: -1, dy: -1)
        let caret = field.convert(field.caretRect(for: try #require(field.selectedTextRange).end), to: window)
        #expect(seen.contains(caret), "\(caret) in \(seen)")
    }

    /// The follow to the foot is for typing at the end: a change higher up leaves the card where the cursor is.
    @Test(arguments: [
        ("", "r", true), ("run", "run it", true), ("run it", "run", true), ("aaa", "aaaa", true), ("run\n", "run\n\n", true),
        // A word put right as the space after it goes in.
        ("run teh ", "run the", true),
        ("one\ntwo", "one\n\ntwo", false), ("run tests", "run only tests", false), ("run it", "Run it", false),
    ])
    func tellsTypingAtTheEndFromAChangeAboveIt(old: String, new: String, atEnd: Bool) {
        #expect(changedAtEnd(from: old, to: new) == atEnd, "\(old) to \(new)")
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}

/// SwiftUI builds its accessibility tree, which is how a test presses its buttons, only while accessibility is on. A simulator
/// that a UI tool has been used on keeps it on; a new one (CI's) has never had it. So the tests switch it on themselves, with
/// the switch in libAccessibility (private, and only ever in the test bundle), and put it back as it was.
@MainActor
private enum AccessibilityForTests {
    private typealias Read = @convention(c) () -> Int32
    private typealias Write = @convention(c) (Int32) -> Void
    private static let library = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW)
    private static let read = dlsym(library, "_AXSAutomationEnabled").map { unsafeBitCast($0, to: Read.self) }
    private static let write = dlsym(library, "_AXSSetAutomationEnabled").map { unsafeBitCast($0, to: Write.self) }
    /// The tests that want it now: they can overlap, and the first one's "as it was" is the only true one.
    private static var users = 0
    private static var before: Int32 = 0

    static var isOn: Bool { (read?() ?? 0) != 0 }

    static func on() throws {
        let read = try #require(read, "libAccessibility has no _AXSAutomationEnabled")
        let write = try #require(write, "libAccessibility has no _AXSSetAutomationEnabled")
        if users == 0 {
            before = read()
            write(1)
        }
        users += 1
    }

    static func restore() {
        users -= 1
        if users == 0 { write?(before) }
    }
}
