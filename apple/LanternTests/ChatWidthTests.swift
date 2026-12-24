import LanternStore
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// Nothing in a chat is wider than the screen. A row of four photos you sent was, and took the whole page with it: the
/// messages and the question docked under them, both cut off at both edges.
@MainActor
@Suite("A chat's width", .serialized)
struct ChatWidthTests {
    /// An iPhone SE with larger display zoom (and a narrow column on an iPad), a small iPhone, and a large one.
    nonisolated private static let widths: [CGFloat] = [320, 375, 430]

    @Test(arguments: [1, 2, 3, 4], [DynamicTypeSize.large, .accessibility5])
    func photosYouSentNeverWidenThePage(count: Int, size: DynamicTypeSize) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let model = Fixture.chat.model(appVersion: "1")
        model.sync.pretend(Fixture.sentPhotos(count), for: "b")
        model.sync.flush()
        for width in Self.widths {
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: width, height: 900)
            window.rootViewController = UIHostingController(rootView: ChatScreen(slot: "b").environment(model).environment(\.dynamicTypeSize, size))
            window.isHidden = false
            defer { window.isHidden = true }
            try await Task.sleep(for: .milliseconds(700))
            // The chat's own scroll view and the docked card's, and every piece of selectable words in them.
            let views = all(UIScrollView.self, in: window)
            let words = views.compactMap { ($0 as? UITextView)?.text }
            try #require(words.contains { $0.contains("they differ in the header") }, "the messages are drawn")
            try #require(words.contains { $0.contains("Which header") }, "the question is docked")
            for view in views {
                let frame = view.convert(view.bounds, to: window)
                let what = (view as? UITextView).map { "\u{201C}\($0.text.prefix(30))\u{201D}" } ?? "a scroll view"
                #expect(frame.minX >= -0.5 && frame.maxX <= width + 0.5, "\(what) from \(frame.minX) to \(frame.maxX) on a screen \(width) wide")
            }
        }
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}
