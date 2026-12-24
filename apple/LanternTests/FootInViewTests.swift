import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// A docked card being replied to ends in Send and Back. When the card is taller than the room the keyboard leaves it, it is
/// scrolled to them, or nobody knows they are there.
@MainActor
@Suite("The foot of a card being replied to")
struct FootInViewTests {
    /// A scroll view with room for `room` of the `content` points in it.
    private func card(on: Bool, content: CGFloat, room: CGFloat, atEnd: Bool) -> some View {
        ScrollView { Color.clear.frame(height: content) }
            .keepingFootInView(on, atEnd: atEnd, content: content, limit: room)
            .frame(height: room)
    }

    /// How far each card in turn is scrolled, the same view taking each shape after the last.
    private func offsets(_ shapes: [(on: Bool, content: CGFloat, room: CGFloat)], atEnd: Bool = true) async throws -> [CGFloat] {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        var host: UIHostingController<AnyView>?
        var seen: [CGFloat] = []
        for shape in shapes {
            let view = AnyView(card(on: shape.on, content: shape.content, room: shape.room, atEnd: atEnd))
            if let host {
                host.rootView = view
            } else {
                host = UIHostingController(rootView: view)
                window.rootViewController = host
                window.isHidden = false
            }
            window.layoutIfNeeded()
            try await Task.sleep(for: .milliseconds(400))
            seen.append(try #require(scroller(in: window)).contentOffset.y.rounded())
        }
        window.isHidden = true
        return seen
    }

    private func scroller(in view: UIView) -> UIScrollView? {
        if let found = view as? UIScrollView { return found }
        return view.subviews.lazy.compactMap { scroller(in: $0) }.first
    }

    @Test func goesToTheFootWhenReplyingStartsAndStaysThereAsTheRoomAndTheNoteChange() async throws {
        #expect(try await offsets([
            (on: false, content: 400, room: 300),
            (on: true, content: 400, room: 300),
            // The keyboard came up.
            (on: true, content: 400, room: 200),
            // The note grew by two lines.
            (on: true, content: 450, room: 200),
        ]) == [0, 100, 200, 250])
    }

    @Test func leavesACardThatIsNotBeingRepliedToWhereItIs() async throws {
        #expect(try await offsets([(on: false, content: 400, room: 300), (on: false, content: 450, room: 200)]) == [0, 0])
    }

    /// Typing above the end: the line that goes in is where the cursor is, not at the foot. The keyboard arriving still goes.
    @Test func staysPutAsALineGoesInAboveTheEndButStillFollowsTheRoom() async throws {
        #expect(try await offsets([
            (on: true, content: 400, room: 300),
            (on: true, content: 450, room: 300),
            (on: true, content: 450, room: 200),
        ], atEnd: false) == [100, 100, 250])
    }

    @Test func doesNothingToACardThatFits() async throws {
        #expect(try await offsets([(on: true, content: 150, room: 300), (on: true, content: 200, room: 300)]) == [0, 0])
    }
}
