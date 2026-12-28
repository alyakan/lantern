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
        // At the usual text size, whatever the simulator was left on: what fits on a line is what is measured.
        let view = TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0).environment(\.dynamicTypeSize, .large)
        let host = UIHostingController(rootView: view)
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

    // Words too long to stand beside the time keep the line to themselves, and the time has the next one.
    @Test func underAStepsLineTooLongToShareIt() throws {
        let names = ["Read", "Read", "Grep", "Bash", "Bash", "Skill", "Agent"]
        #expect(try height(stepsLine(names, at: 1_700_000_000_000)) > height(stepsLine(names, at: nil)))
        #expect(try height(stepsLine(at: 1_700_000_000_000)) == height(stepsLine(at: nil)))
    }

    // The line is one button with a label of its own, so the time beside the words has to be in it to be heard.
    @Test func isSaidWithTheStepsLine() async throws {
        try AccessibilityForTests.on()
        defer { AccessibilityForTests.restore() }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.traitOverrides.preferredContentSizeCategory = .large
        let row = try stepsLine(at: 1_700_000_000_000)
        window.rootViewController = UIHostingController(rootView: TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(900))
        let said = buttons(in: window).compactMap(\.accessibilityLabel)
        #expect(said.contains { $0.contains("finished at \(clockTime(1_700_000_000_000))") }, "\(said)")
    }

    /// The steps line of a turn that ran the tools named and said so, its reply finishing at `at`.
    private func stepsLine(_ names: [String] = ["Read"], at: Int?) throws -> TimelineRow {
        let steps: [Item] = names.enumerated().map { .step(StepItem(id: "s\($0.offset)", name: $0.element, summary: "notes-\($0.offset).md")) }
        let items = steps + [
            .assistant(AssistantItem(id: "a", text: "It is there.", streaming: false, at: at)),
            .turn(TurnItem(id: "t", isError: false, result: "ok", durationMs: 42_000)),
        ]
        return try #require(timeline(items).first { $0.kind == .steps })
    }

    private func picture(_ row: TimelineRow) throws -> Data {
        let view = TimelineRowView(row: row, actions: ChatActions(slot: "time"), now: 0).environment(\.dynamicTypeSize, .large)
        let renderer = ImageRenderer(content: view.frame(width: 370))
        return try #require(renderer.uiImage?.pngData())
    }
}
