import Foundation
import Testing
@testable import LanternView

@Suite("Drawing diagrams one at a time, in time")
@MainActor
struct DiagramLineTests {
    @Test func aDiagramIsKeptUnderAHashOfItsKindThemeAndSource() {
        let key = diagramKey(.mermaid, source: "flowchart LR\n  A --> B", dark: false)
        #expect(key.count == 64)
        #expect(key.allSatisfy { $0.isHexDigit })
        #expect(key == diagramKey(.mermaid, source: "flowchart LR\n  A --> B", dark: false))
        #expect(key != diagramKey(.mermaid, source: "flowchart LR\n  A --> B", dark: true))
        #expect(key != diagramKey(.svg, source: "flowchart LR\n  A --> B", dark: false))
        #expect(key != diagramKey(.mermaid, source: "flowchart LR\n  A --> C", dark: false))
        // The source never shows in the key.
        #expect(!diagramKey(.svg, source: "<svg>secret</svg>", dark: false).contains("secret"))
    }

    @Test func aSourcePastTheLimitIsTooLargeToDraw() {
        #expect(!diagramTooLarge(String(repeating: "a", count: diagramMaxSource)))
        #expect(diagramTooLarge(String(repeating: "a", count: diagramMaxSource + 1)))
        // Counted in bytes, as the web view gets it.
        #expect(diagramTooLarge(String(repeating: "é", count: diagramMaxSource / 2 + 1)))
    }

    @Test func workThatReportsInTimeGivesItsResult() async throws {
        let value: Int = try await timed(limit: .seconds(5)) { finish in
            Task { @MainActor in finish(.success(7)) }
        }
        #expect(value == 7)
    }

    @Test func workThatNeverReportsTimesOut() async {
        await #expect(throws: TimedOut.self) {
            let _: Int = try await timed(limit: .milliseconds(50)) { _ in }
        }
    }

    @Test func aLateOrSecondReportIsIgnored() async throws {
        var later: ((Result<Int, Error>) -> Void)?
        let value: Int = try await timed(limit: .seconds(5)) { finish in
            later = finish
            finish(.success(1))
        }
        later?(.success(2))
        later?(.failure(TimedOut()))
        #expect(value == 1)
    }

    @MainActor private final class Log {
        var lines: [String] = []
    }

    @Test func jobsRunOneAfterAnotherEvenWhenOneFails() async throws {
        let line = SerialLine()
        let log = Log()
        // Main-actor tasks start in the order they're made, so the first takes the line first.
        let first = Task { @MainActor in
            try await line.run {
                log.lines.append("first starts")
                try await Task.sleep(for: .milliseconds(80))
                log.lines.append("first ends")
                throw TimedOut()
            }
        }
        let second = Task { @MainActor in
            try await line.run {
                log.lines.append("second starts")
                return 2
            }
        }
        _ = try? await first.value
        let value = try await second.value
        #expect(value == 2)
        #expect(log.lines == ["first starts", "first ends", "second starts"])
    }

    @Test func aJobsTimeLimitCountsOnlyItsOwnWork() async throws {
        let line = SerialLine()
        let slow = Task { @MainActor in
            try await line.run {
                try await Task.sleep(for: .milliseconds(150))
                return 1
            }
        }
        // Waits 150 ms behind the slow job, but its own 100 ms limit starts when it does.
        let quick = Task { @MainActor in
            try await line.run {
                try await timed(limit: .milliseconds(100)) { finish in
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(20))
                        finish(.success(2))
                    }
                }
            }
        }
        let a = try await slow.value
        let b = try await quick.value
        #expect(a == 1)
        #expect(b == 2)
    }
}
