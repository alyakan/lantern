import LanternProtocol
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// The New chat sheet with a made-up Mac's projects and choices, pressed as VoiceOver would press it.
@MainActor
@Suite(.serialized)
struct NewChatSheetTests {
    private static let words = "Fix the flaky sign-in test"

    private func shown() async throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        // Whatever size the simulator was left on: at the largest, two agents are a row, not side by side.
        window.traitOverrides.preferredContentSizeCategory = .large
        let sheet = NewChatSheet(draft: NewChatDraft(text: Self.words), started: { _ in }, stand: (Fixture.projects, Fixture.controls))
        window.rootViewController = UIHostingController(rootView: sheet.environment(Fixture.home.model(appVersion: "1")))
        window.makeKeyAndVisible()
        try await settle()
        return window
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(900)) }

    private func typing(in view: UIView) -> UITextView? {
        if let field = view as? UITextView, field.isFirstResponder { return field }
        return view.subviews.lazy.compactMap { typing(in: $0) }.first
    }

    /// The chip's words: what will run.
    private func chip(_ window: UIWindow) -> String? {
        buttons(in: window).compactMap(\.accessibilityLabel).first { $0.hasPrefix("Runs on: ") }
    }

    private func ticked(_ window: UIWindow) -> [String] {
        buttons(in: window).filter { $0.accessibilityTraits.contains(.selected) }.compactMap(\.accessibilityLabel)
    }

    @Test func anotherModelIsTwoTapsAndTheChoicesStayOpen() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        #expect(chip(window) == "Runs on: Claude · Opus 5.5")

        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        try press("Sonnet 5.5", in: window)
        try await settle()
        // Still open, with the new one ticked and its effort there to choose: nothing to reopen.
        #expect(ticked(window).contains("Sonnet 5.5"))
        #expect(button("Effort: Default", in: window) != nil)
        try press("Done", in: window)
        try await settle()
        #expect(chip(window) == "Runs on: Claude · Sonnet 5.5")
    }

    @Test func anotherAgentSwapsWhatIsUnderItInPlace() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        let agents = try #require(segments(in: window))
        agents.selectedSegmentIndex = 1
        agents.sendActions(for: .valueChanged)
        try await settle()
        #expect(button("GPT-5", in: window) != nil)
        // Nothing of Claude's is left, nor a page further for it but Cards.
        #expect(button("Sonnet 5.5", in: window) == nil)
        try press("Done", in: window)
        try await settle()
        #expect(chip(window) == "Runs on: Codex · Usual model")
    }

    private func segments(in view: UIView) -> UISegmentedControl? {
        view as? UISegmentedControl ?? view.subviews.lazy.compactMap { segments(in: $0) }.first
    }

    @Test func theAccountIsAPageFurtherAndDoneThereIsDone() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        #expect(button("Work", in: window) == nil)
        try press("More options", in: window)
        try await settle()
        try press("Work", in: window)
        try await settle()
        #expect(ticked(window).contains("Work"))
        try press("Done", in: window)
        try await settle()
        #expect(chip(window) == "Runs on: Claude · Work · Opus 5.5")
        #expect(button("Done", in: window) == nil)
        #expect(typing(in: window)?.text == Self.words)
    }

    // MARK: The phone turned while they are open

    private func turn(_ window: UIWindow, onItsSide: Bool) async throws {
        window.traitOverrides.verticalSizeClass = onItsSide ? .compact : .regular
        try await settle()
        try await settle()
    }

    @Test func turningThePhoneKeepsTheChoicesOpen() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        try await turn(window, onItsSide: true)
        #expect(button("Sonnet 5.5", in: window) != nil, "closed by turning on its side")
        try await turn(window, onItsSide: false)
        #expect(button("Sonnet 5.5", in: window) != nil, "closed by turning upright")
        try press("Done", in: window)
        try await settle()
        #expect(button("Sonnet 5.5", in: window) == nil)
        #expect(typing(in: window)?.text == Self.words)
        // And they open again.
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        #expect(button("Sonnet 5.5", in: window) != nil)
    }

    @Test func choicesOpenedOnItsSideStayOpenTurnedUpright() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        try await turn(window, onItsSide: true)
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        #expect(button("Sonnet 5.5", in: window) != nil)
        try await turn(window, onItsSide: false)
        #expect(button("Sonnet 5.5", in: window) != nil, "closed by turning upright")
        // And finishing there still gives the words back.
        try press("Done", in: window)
        try await settle()
        #expect(button("Done", in: window) == nil)
        #expect(typing(in: window)?.text == Self.words)
    }

    @Test func doneInTheSheetGivesBackTheWordsAndTheKeyboard() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown()
        defer { window.isHidden = true }
        try await turn(window, onItsSide: true)
        try press("Runs on: Claude · Opus 5.5", in: window)
        try await settle()
        try press("Done", in: window)
        try await settle()
        #expect(button("Done", in: window) == nil)
        #expect(typing(in: window)?.text == Self.words)
    }
}
