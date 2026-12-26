import LanternView
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// The message box as a terminal: its "!" is kept in the text and never shown, and Backspace or the cross leaves it.
@MainActor
@Suite(.serialized)
struct TerminalBoxTests {
    @Observable final class Draft { var text = "" }

    struct Box: View {
        @Bindable var draft: Draft
        @State private var held: [String] = []
        var body: some View {
            VStack {
                Spacer()
                Composer(text: $draft.text, working: false, held: $held, send: { _ in }, stop: {})
            }
        }
    }

    private func opened(_ text: String = "") async throws -> (UIWindow, UITextView, Draft) {
        let draft = Draft()
        draft.text = text
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: Box(draft: draft).environment(Fixture.chat.model(appVersion: "1")))
        window.makeKeyAndVisible()
        try await Task.sleep(for: .milliseconds(500))
        let field = try #require(all(UITextView.self, in: window).first { $0.isEditable && $0.isUserInteractionEnabled && $0.text != "x" })
        #expect(field.becomeFirstResponder())
        try await Task.sleep(for: .milliseconds(500))
        return (window, field, draft)
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(300)) }

    @Test func theBangIsNotShownAndTypingGoesOn() async throws {
        let (window, field, draft) = try await opened()
        defer { window.isHidden = true }
        field.insertText("!")
        try await settle()
        #expect(draft.text == "!")
        #expect(field.text == "")
        for letter in "git st" { field.insertText(String(letter)) }
        try await settle()
        #expect(draft.text == "!git st")
        #expect(field.text == "git st")
        field.selectedRange = NSRange(location: 3, length: 0)
        field.insertText("k")
        try await settle()
        #expect(draft.text == "!gitk st")
        #expect(field.selectedRange.location == 4, "the cursor stays where it was typed")
    }

    /// Keys faster than the screen: all of them land before SwiftUI has taken the "!" out of the field.
    @Test func fastTypingAfterTheBangLosesNothing() async throws {
        let (window, field, draft) = try await opened()
        defer { window.isHidden = true }
        for letter in "!git" { field.insertText(String(letter)) }
        try await settle()
        #expect(draft.text == "!git")
        #expect(field.text == "git")
    }

    @Test func aPastedCommandsOwnBangIsNotDoubled() async throws {
        let (window, field, draft) = try await opened()
        defer { window.isHidden = true }
        field.insertText("!curl x")
        try await settle()
        #expect(draft.text == "!curl x")
        #expect(field.text == "curl x")
        field.selectAll(nil)
        field.insertText("!ls")
        try await settle()
        #expect(draft.text == "!ls")
        #expect(field.text == "ls")
    }

    @Test func backspaceAtTheStartLeavesItAndKeepsTheWords() async throws {
        let (window, field, draft) = try await opened("!git")
        defer { window.isHidden = true }
        field.selectedRange = NSRange(location: 4, length: 0)
        field.deleteBackward()
        try await settle()
        #expect(draft.text == "!gi", "elsewhere it is an ordinary Backspace")
        field.selectedRange = NSRange(location: 0, length: 0)
        field.deleteBackward()
        try await settle()
        #expect(draft.text == "gi")
        #expect(field.text == "gi")
    }

    @Test func backspaceInAnEmptyOneLeavesIt() async throws {
        let (window, field, draft) = try await opened()
        defer { window.isHidden = true }
        field.insertText("!")
        try await settle()
        field.deleteBackward()
        try await settle()
        #expect(draft.text == "")
    }

    /// Typed where it changes nothing (the text has its "!" already), it still goes.
    @Test func aSecondBangGoesToo() async throws {
        let (window, field, draft) = try await opened("!git")
        defer { window.isHidden = true }
        field.selectedRange = NSRange(location: 0, length: 0)
        field.insertText("!")
        try await settle()
        #expect(draft.text == "!git")
        #expect(field.text == "git")
    }

    /// Run or sent, the box is emptied by the screen while the field still has the keyboard.
    @Test(arguments: ["!git", "hello"])
    func theBoxEmptiesOnceItIsSent(typed: String) async throws {
        let (window, field, draft) = try await opened()
        defer { window.isHidden = true }
        for letter in typed { field.insertText(String(letter)) }
        try await settle()
        draft.text = ""
        try await settle()
        #expect(field.text == "")
        field.insertText("next")
        try await settle()
        #expect(draft.text == "next")
    }

    /// Return in a terminal is a line of the command: no list is started from it.
    @Test func returnStartsNoList() async throws {
        let (window, field, draft) = try await opened("!- x")
        defer { window.isHidden = true }
        field.selectedRange = NSRange(location: 3, length: 0)
        field.insertText("\n")
        try await settle()
        #expect(draft.text == "!- x\n")
    }

    @Test func theCrossLeavesIt() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let (window, _, draft) = try await opened("!git status")
        defer { window.isHidden = true }
        try press("Leave the terminal", in: window)
        try await settle()
        #expect(draft.text == "git status")
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}
