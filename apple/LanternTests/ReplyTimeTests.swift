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

    // The time shares the line, so the row is no taller: it is the picture of it that differs.
    @Test func onTheStepsLineOfATurnThatOnlyReadAndRan() throws {
        #expect(try picture(stepsLine(at: 1_700_000_000_000)) != picture(stepsLine(at: nil)))
    }

    /// The steps line of a turn that read one file and said so, its reply finishing at `at`.
    private func stepsLine(at: Int?) throws -> TimelineRow {
        let items: [Item] = [
            .step(StepItem(id: "s", name: "Read", summary: "notes.md")),
            .assistant(AssistantItem(id: "a", text: "It is there.", streaming: false, at: at)),
            .turn(TurnItem(id: "t", isError: false, result: "ok", durationMs: 42_000)),
        ]
        return try #require(timeline(items).first { $0.kind == .steps })
    }

    private func picture(_ row: TimelineRow) throws -> Data {
        let renderer = ImageRenderer(content: TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0).frame(width: 370))
        return try #require(renderer.uiImage?.pngData())
    }
}
