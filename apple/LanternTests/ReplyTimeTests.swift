import LanternSync
import LanternView
import SwiftUI
import Testing
@testable import Lantern

/// A message's own time takes no room in the chat, and is there for VoiceOver. (Which row has one is decided in LanternKit, see
/// RowTimeTests.)
@MainActor
@Suite("A message's time stays out of the way", .serialized)
struct DrawnTimeTests {
    private static let at = 1_700_000_000_000

    private func reply(at: Int?) -> TimelineRow { .assistant(AssistantItem(id: "a", text: "All of it is in.", streaming: false, at: at), files: []) }
    private func mine(at: Int?) -> TimelineRow { .user(UserItem(id: "u", text: "Is all of it in?", at: at, sentBy: nil)) }
    private func turn(at: Int?) -> TimelineRow { .turn(TurnItem(id: "t", isError: false, stopped: true, result: nil, durationMs: 1000, at: at)) }

    @Test func takesNoRoom() {
        for row in [reply, mine, turn] { #expect(size(row(Self.at)) == size(row(nil))) }
    }

    @Test func isNotDrawnUntilTheChatIsPulled() throws {
        for row in [reply, mine, turn] { #expect(try picture(row(Self.at)) == picture(row(nil))) }
    }

    // The end of a turn that went well has no line, and its time must not make one.
    @Test func makesNoRowOfATurnThatEndedWell() {
        let end = TimelineRow.turn(TurnItem(id: "t", isError: false, result: "ok", durationMs: 1000, at: Self.at))
        func height(_ rows: [TimelineRow]) -> CGFloat {
            let view = VStack(spacing: 14) { ForEach(rows) { TimelineRowView(row: $0, actions: ChatActions(slot: "time"), now: 0) } }
            return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 370, height: 2000)).height
        }
        #expect(height([mine(at: nil), end, reply(at: nil)]) == height([mine(at: nil), reply(at: nil)]))
    }

    @Test func isSaidByVoiceOver() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let rows = VStack { ForEach([mine(at: Self.at), reply(at: Self.at)]) { TimelineRowView(row: $0, actions: ChatActions(slot: "time"), now: 0) } }
        window.rootViewController = UIHostingController(rootView: rows)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(900))
        let said = labels(in: window)
        #expect(said.contains("Sent at \(clockTime(Self.at))"), "\(said)")
        #expect(said.contains("Finished at \(clockTime(Self.at))"), "\(said)")
    }

    private func labels(in root: NSObject) -> [String] {
        let own = root.isAccessibilityElement ? [root.accessibilityLabel].compactMap { $0 } : []
        let inside = (root.accessibilityElements ?? []).compactMap { $0 as? NSObject } + ((root as? UIView)?.subviews ?? [])
        return own + inside.flatMap(labels)
    }

    private func size(_ row: TimelineRow) -> CGSize {
        let view = TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0)
        return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 370, height: 2000))
    }

    private func picture(_ row: TimelineRow) throws -> Data {
        let renderer = ImageRenderer(content: TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0).frame(width: 370))
        return try #require(renderer.uiImage?.pngData())
    }
}

@MainActor
@Suite("A pull that shows the times")
struct TimesPullTests {
    @Test(arguments: [(-10.0, 0.0, true), (-10, 5, true), (-10, -5, true), (-10, 8, false), (-10, -8, false), (0, 10, false), (10, 0, false), (0, 0, false)])
    func isToTheLeftMoreThanUpOrDown(x: Double, y: Double, pulls: Bool) {
        let start = CGPoint(x: 200, y: 300)
        #expect(TimesPull.isPull(from: start, to: CGPoint(x: start.x + x, y: start.y + y)) == pulls)
    }
}
