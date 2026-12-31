import LanternProtocol
import LanternSync
import SwiftUI
import Testing
import UIKit
@testable import Lantern

@MainActor
@Suite("A chat's highlights page on screen", .serialized)
struct HighlightsPageTests {
    private func chat(_ replies: Int) -> ChatView {
        var view = ChatView()
        view.loaded = true
        for n in 1 ... replies {
            view.items += [
                .user(UserItem(id: "u\(n)", text: "Question \(n)", at: nil, sentBy: nil)),
                .assistant(AssistantItem(id: "a\(n)", text: "The answer to question number \(n). It has more to it.", streaming: false)),
                .turn(TurnItem(id: "t\(n)", isError: false, result: nil, durationMs: 1)),
            ]
        }
        return view
    }

    private func views<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { views(type, in: $0) }
    }

    @Test func itOpensOnTheNewestReplyStaysThereAndAsksForCards() async throws {
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(chat(5), for: "e")
        #expect(!model.highlightChats.has("e"))
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: HighlightsPage(slot: "e", live: LiveWords(), reply: { _ in }, openFile: { _ in }, openThread: { _ in })
            .themed().environment(model))
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        try await Task.sleep(for: .milliseconds(900))
        #expect(model.highlightChats.has("e"))
        let cards = try #require(views(UIScrollView.self, in: window).first { $0.contentSize.width > $0.bounds.width * 2 })
        func atTheEnd() -> Bool { cards.contentOffset.x + cards.bounds.width > cards.contentSize.width - cards.bounds.width / 2 }
        #expect(atTheEnd(), "it did not open at its newest card")

        // A reply that comes while the newest is in view is shown.
        let before = cards.contentSize.width
        model.sync.pretend(chat(6), for: "e")
        model.sync.flush()
        try await Task.sleep(for: .milliseconds(1200))
        #expect(cards.contentSize.width > before)
        #expect(atTheEnd(), "a new reply did not come into view")
    }

    @Test func aReaderFurtherBackIsLeftThereWhenAReplyComes() async throws {
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(chat(5), for: "e")
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: HighlightsPage(slot: "e", live: LiveWords(), reply: { _ in }, openFile: { _ in }, openThread: { _ in })
            .themed().environment(model))
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        try await Task.sleep(for: .milliseconds(900))
        let cards = try #require(views(UIScrollView.self, in: window).first { $0.contentSize.width > $0.bounds.width * 2 })
        let card = (cards.contentSize.width + 12) / 5
        cards.setContentOffset(CGPoint(x: cards.contentOffset.x - 2 * card, y: 0), animated: false)
        try await Task.sleep(for: .milliseconds(500))
        let there = cards.contentOffset.x
        model.sync.pretend(chat(6), for: "e")
        model.sync.flush()
        try await Task.sleep(for: .milliseconds(1200))
        #expect(abs(cards.contentOffset.x - there) < 2)
    }

    @Test func theWordsOfAPassingStepAreNotShown() async throws {
        let live = LiveWords()
        let passing = Task { await live.follow("Reading files") }
        try await Task.sleep(for: .milliseconds(150))
        passing.cancel()
        await passing.value
        #expect(live.shown == nil)
        await live.follow("Running tests")
        #expect(live.shown == "Running tests")
    }
}
