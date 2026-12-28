import LanternSync
import LanternView
import SwiftUI
import Testing
@testable import Lantern

/// The rows that end a turn draw when it finished. (Which row says it is decided in LanternKit, see FinishedTests.)
@MainActor
@Suite("A reply's time is drawn")
struct DrawnReplyTimeTests {
    private let reply = AssistantItem(id: "a", text: "All of it is in.", streaming: false)

    private func height(_ row: TimelineRow) -> CGFloat {
        let host = UIHostingController(rootView: TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0))
        return host.sizeThatFits(in: CGSize(width: 370, height: 2000)).height
    }

    @Test func underAReplyWhoseTurnHasNoEndOfItsOwn() {
        #expect(height(.assistant(reply, files: [], ended: 1_700_000_000_000)) > height(.assistant(reply, files: [])))
    }

    @Test func onTheLineAGoodTurnEndsWith() {
        let turn = TurnItem(id: "t", isError: false, result: "ok", durationMs: 1000)
        #expect(height(.turn(turn, ended: 1_700_000_000_000)) > height(.turn(turn)))
    }
}
