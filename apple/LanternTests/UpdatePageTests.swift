import LanternSync
import SwiftUI
import Testing
import UIKit
@testable import Lantern
@testable import LanternView

/// "Read it all" on a coordinator's update opens a page of all it wrote: the way back closes it, and a file it names opens over the
/// chat once the page is gone.
@MainActor
@Suite("An update's page", .serialized)
struct UpdatePageTests {
    @MainActor final class Opened { var urls: [(url: URL, underPage: Bool)] = [] }

    private let row = UpdateRow(item: AssistantItem(id: "u", text: "Everything is in. The change is in `src/app.ts:4`. w2 and w9 are next.", streaming: false),
                                headline: "The release is ready.", needs: [], done: [], more: 0, hasWords: true, files: [])

    private func shown(_ opened: Opened) async throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let card = UpdateCard(slot: "u", row: row, open: nil)
            .environment(Fixture.chat.model(appVersion: "1"))
            .environment(\.threadIds, ["w2": ThreadRef(slot: "s1002", name: "Login form")])
            .environment(\.openURL, OpenURLAction { url in
                opened.urls.append((url, window.rootViewController?.presentedViewController != nil))
                return .handled
            })
        window.rootViewController = UIHostingController(rootView: card)
        window.makeKeyAndVisible()
        try await Task.sleep(for: .milliseconds(400))
        return window
    }

    private func until(_ what: String, _ met: () -> Bool) async throws {
        for _ in 0 ..< 60 where !met() { try await Task.sleep(for: .milliseconds(50)) }
        try #require(met(), "never: \(what)")
    }

    @Test func opensAndGoesBackToTheChat() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let window = try await shown(Opened())
        defer { window.isHidden = true }
        #expect(all(ChatTextView.self, in: window).isEmpty, "the words are not in the card")
        try press("Read it all", in: window)
        try await until("the page is open") { !all(ChatTextView.self, in: window).isEmpty }
        let back = UIDevice.current.userInterfaceIdiom == .pad ? "Close" : "Back to the chat"
        try await until("its way back is there") { button(back, in: window) is UIControl }
        try await Task.sleep(for: .milliseconds(700))
        // A bar button takes no press from accessibilityActivate: a touch it is.
        (button(back, in: window) as? UIControl)?.sendActions(for: .touchUpInside)
        try await until("the page is closed") { window.rootViewController?.presentedViewController == nil }
    }

    @Test func aFileItNamesOpensOnceThePageIsClosed() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let opened = Opened()
        let window = try await shown(opened)
        defer { window.isHidden = true }
        try press("Read it all", in: window)
        try await until("the page is open") { !all(ChatTextView.self, in: window).isEmpty }
        try await Task.sleep(for: .milliseconds(700))
        let file = try #require(FileLink.url(path: "src/app.ts", line: 4))
        let words = try #require(all(ChatTextView.self, in: window).first)
        words.openURL?(file)
        try await until("the file is opened") { !opened.urls.isEmpty }
        #expect(opened.urls.map(\.url) == [file])
        #expect(opened.urls.allSatisfy { !$0.underPage }, "a page still on the chat would swallow it")
    }

    @Test func aThreadItNamesIsATitledLinkThatOpensOnceThePageIsClosed() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let opened = Opened()
        let window = try await shown(opened)
        defer { window.isHidden = true }
        try press("Read it all", in: window)
        try await until("the page is open") { !all(ChatTextView.self, in: window).isEmpty }
        try await Task.sleep(for: .milliseconds(700))
        let words = try #require(all(ChatTextView.self, in: window).first)
        #expect(words.attributedText.string.contains("Login form"))
        #expect(words.attributedText.string.contains("w9"), "an id that is no thread's stays as written")
        #expect(!words.attributedText.string.contains("w2"))
        var links: [URL] = []
        words.attributedText.enumerateAttribute(.link, in: NSRange(location: 0, length: words.attributedText.length)) { value, _, _ in
            if let url = value as? URL { links.append(url) }
        }
        let thread = try #require(links.first { ThreadLink.slot(of: $0) == "s1002" })
        words.openURL?(thread)
        try await until("the thread is opened") { !opened.urls.isEmpty }
        #expect(opened.urls.map(\.url) == [thread])
        #expect(opened.urls.allSatisfy { !$0.underPage })
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}
