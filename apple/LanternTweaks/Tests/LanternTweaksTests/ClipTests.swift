#if DEBUG
import AVFoundation
import Foundation
import Testing
@testable import LanternTweaks

@Suite("When a recording stops, and how often it takes a picture")
struct ClipTests {
    /// Feeds 60 pictures a second to a judge, changing while `moving` says so, and says when it stopped.
    private func stops(_ moving: (Double) -> Bool) -> Double {
        var judge = StillJudge()
        var time = 0.0
        while time < 10 {
            time += 1.0 / 60
            if judge.done(at: time, changed: moving(time)) { return time }
        }
        return time
    }

    @Test func aScreenThatNeverMovesIsStillRecordedForALittleWhile() {
        #expect(abs(stops { _ in false } - 0.6) < 0.02)
    }

    @Test func itStopsAQuarterSecondAfterTheLastChange() {
        #expect(abs(stops { $0 < 1.4 } - 1.65) < 0.03)
    }

    @Test func aPauseInsideAnAnimationShorterThanThatDoesNotEndIt() {
        #expect(abs(stops { $0 < 0.7 || ($0 > 0.85 && $0 < 1.2) } - 1.45) < 0.03)
    }

    @Test func aScreenThatNeverSettlesStopsAtFourSeconds() {
        #expect(abs(stops { _ in true } - 4) < 0.02)
    }

    @Test func aCheapPictureIsTakenAtEveryRefreshAndAnExpensiveOneAtEveryOther() {
        var cheap = CapturePace()
        cheap.took(0.004)
        #expect(cheap.due(since: 1.0 / 60))
        var dear = CapturePace()
        dear.took(0.020)
        #expect(!dear.due(since: 1.0 / 60))
        #expect(dear.due(since: 2.0 / 60))
        // However dear, never fewer than 30 a second.
        var awful = CapturePace()
        awful.took(0.5)
        #expect(awful.due(since: 2.0 / 60))
    }

    private func picture(_ fill: UInt8, stride: Int = 64, rows: Int = 16) -> [UInt8] { [UInt8](repeating: fill, count: stride * rows) }

    private func differs(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        a.withUnsafeBytes { left in
            b.withUnsafeBytes { right in PictureChange.differs(left.baseAddress!, right.baseAddress!, rows: 16, used: 60, stride: 64) }
        }
    }

    @Test func theLastSubPixelOfASettlingSpringIsNotAChangeAndAMovedShapeIs() {
        let base = picture(100)
        #expect(!differs(base, base))
        var faint = base
        for i in 0..<20 { faint[i] = 103 }
        #expect(!differs(base, faint))
        var moved = base
        for i in 0..<20 { moved[i] = 200 }
        #expect(differs(base, moved))
        // What is past the picture's own width in a row is never looked at.
        var padding = base
        for i in 60..<64 { padding[i] = 0 }
        #expect(!differs(base, padding))
    }

    @Test func theQuickWayIsBelievedOnlyWhenItShowsWhatTheScreenShows() {
        func share(_ a: [UInt8], _ b: [UInt8]) -> Double {
            a.withUnsafeBytes { left in b.withUnsafeBytes { right in PictureChange.mismatch(left.baseAddress!, right.baseAddress!, width: 16, height: 16, stride: 64) } }
        }
        let base = picture(100)
        #expect(share(base, base) == 0)
        // Edges drawn a shade differently are no matter; a part that is missing is.
        var shade = base
        for i in shade.indices { shade[i] = 130 }
        #expect(share(base, shade) == 0)
        var missing = base
        for i in 0..<256 { missing[i] = 250 }
        #expect(share(base, missing) > 0.2)
    }

    @Test func theRecordingIsAnMp4WithTheTimesItWasGiven() async throws {
        let writer = try #require(ClipWriter(width: 64, height: 128))
        for (i, at) in [0.0, 0.05, 0.1, 0.4].enumerated() {
            let buffer = try #require(writer.buffer())
            CVPixelBufferLockBaseAddress(buffer, [])
            memset(CVPixelBufferGetBaseAddress(buffer)!, Int32(i * 60), CVPixelBufferGetBytesPerRow(buffer) * CVPixelBufferGetHeight(buffer))
            CVPixelBufferUnlockBaseAddress(buffer, [])
            writer.append(buffer, at: at)
        }
        let data = try #require(await writer.finish(at: 0.5))
        #expect(data.count > 100 && data.count < 100_000)
        #expect(String(decoding: data[4..<8], as: UTF8.self) == "ftyp")
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("clip-test-\(UUID().uuidString).mp4")
        try data.write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let asset = AVURLAsset(url: file)
        let duration = try await asset.load(.duration).seconds
        #expect(abs(duration - 0.5) < 0.05)
        let track = try #require(try await asset.loadTracks(withMediaType: .video).first)
        #expect(try await track.load(.naturalSize) == CGSize(width: 64, height: 128))
    }
}
#endif
