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

    @Test func aScreenThatNeverMovesIsRecordedLongEnoughForALateStart() {
        #expect(abs(stops { _ in false } - 1.5) < 0.02)
    }

    @Test func itStopsHalfASecondAfterTheLastChange() {
        #expect(abs(stops { $0 < 1.4 } - 1.9) < 0.03)
    }

    @Test func aChangeAsTheReplayResetsIsNotYetTheAnimation() {
        // The screen jumps back to the start, waits a second, then moves for 0.6 s.
        #expect(abs(stops { $0 < 0.05 || ($0 > 1.0 && $0 < 1.6) } - 2.1) < 0.03)
    }

    @Test func aPauseBetweenTwoStepsDoesNotEndIt() {
        #expect(abs(stops { $0 < 0.7 || ($0 > 1.1 && $0 < 1.5) } - 2.0) < 0.03)
    }

    @Test func aShortAnimationStillEndsAHalfSecondAfterItDoes() {
        #expect(abs(stops { $0 < 0.3 } - 0.8) < 0.03)
    }

    @Test func aScreenThatNeverSettlesStopsAtFourSeconds() {
        #expect(abs(stops { _ in true } - 4) < 0.02)
    }

    /// A dark picture with a small part (a few rows: a dot, a thin bar) at `level`, as the writer hands them out.
    private func shade(_ writer: ClipWriter, _ level: Int, rows: Int = 10) throws -> CVPixelBuffer {
        let buffer = try #require(writer.buffer())
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        let base = CVPixelBufferGetBaseAddress(buffer)!, stride = CVPixelBufferGetBytesPerRow(buffer)
        memset(base, 40, stride * CVPixelBufferGetHeight(buffer))
        memset(base + 20 * stride, Int32(level), stride * rows)
        return buffer
    }

    @Test func aFadeTooFaintToSeeBetweenTwoPicturesStillCountsAsMovement() throws {
        let writer = try #require(ClipWriter(width: 64, height: 128))
        defer { writer.cancel() }
        var watch = ChangeWatch()
        _ = watch.changed(try shade(writer, 40))
        // Two levels a picture: none differs from the one before it by more than the noise.
        var seen = 0
        for step in 1...40 where watch.changed(try shade(writer, 40 + step * 2)) { seen += 1 }
        #expect(seen >= 8)
        // The eye sees it too, so the video is not ended while it goes on.
        var eye = ChangeWatch(seenOnly: true)
        _ = eye.changed(try shade(writer, 40))
        var toTheEye = 0
        for step in 1...40 where eye.changed(try shade(writer, 40 + step * 2)) { toTheEye += 1 }
        #expect(toTheEye >= 8)
        // And a part that only shimmers by a level stays still.
        var still = ChangeWatch()
        _ = still.changed(try shade(writer, 100))
        for step in 1...40 { #expect(!still.changed(try shade(writer, 100 + step % 2))) }
    }

    @Test func theEyeLooksBesideTheRecordingAndSaysWhenItLastSawAChange() throws {
        let writer = try #require(ClipWriter(width: 64, height: 128))
        defer { writer.cancel() }
        let eye = Eye()
        for (time, value) in [(0.0, 40), (1.0, 40), (2.0, 200), (3.0, 200), (4.0, 201)] { eye.look(try shade(writer, value), at: time) }
        // Asking waits for everything handed over to have been looked at.
        #expect(eye.lastSeen() == 2)
    }

    @Test func aPictureIsBlankedToOpaqueBlackBeforeItIsDrawnOn() throws {
        let writer = try #require(ClipWriter(width: 64, height: 128))
        defer { writer.cancel() }
        let buffer = try shade(writer, 137, rows: 100)
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        ClipWriter.blank(buffer)
        let base = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        for (x, y) in [(0, 0), (63, 0), (31, 64), (63, 127)] {
            #expect((0..<4).map { base[y * stride + x * 4 + $0] } == [0, 0, 0, 255])
        }
    }

    @Test func aCheapPictureIsTakenAtEveryRefreshAndAnExpensiveOneAtEveryOther() {
        var cheap = CapturePace()
        cheap.took(0.004)
        #expect(cheap.due(since: 1.0 / 60))
        // A screen that refreshes 120 times a second still gives 60 pictures, never more: the Mac refuses more than 300.
        #expect(!cheap.due(since: 1.0 / 120))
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

    /// Dark on the left, light on the right, and between them one column of pixels that is part of each: how an edge that
    /// lies between two pixels is drawn.
    private func edge(at column: Int, mix: UInt8) -> [UInt8] {
        var picture = [UInt8](repeating: 255, count: 64 * 64)
        for y in 0..<64 {
            for x in 0..<16 {
                for c in 0..<4 { picture[y * 64 + x * 4 + c] = x < column ? 0 : x == column ? mix : 255 }
            }
        }
        return picture
    }

    private func seen(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        a.withUnsafeBytes { left in b.withUnsafeBytes { right in PictureChange.seen(left.baseAddress!, right.baseAddress!, rows: 64, used: 64, stride: 64) } }
    }

    @Test func aShiftOfUpToAPixelIsTooSmallToSeeHoweverSharpTheEdge() {
        // A third of a pixel on every row: 72 levels at the edge, and nothing the eye finds.
        #expect(!seen(edge(at: 8, mix: 128), edge(at: 8, mix: 200)))
        // A whole pixel.
        #expect(!seen(edge(at: 8, mix: 250), edge(at: 9, mix: 250)))
        // Two pixels is movement.
        #expect(seen(edge(at: 8, mix: 128), edge(at: 10, mix: 128)))
    }

    @Test func aHairlineThatComesOrGoesAndAFaintFillAreSeen() {
        let plain = [UInt8](repeating: 200, count: 64 * 64)
        var line = plain
        for y in 0..<64 { for c in 0..<3 { line[y * 64 + 20 + c] = 40 } }
        #expect(seen(plain, line))
        #expect(seen(line, plain))
        #expect(seen(plain, [UInt8](repeating: 208, count: 64 * 64)))
        #expect(!seen(plain, [UInt8](repeating: 203, count: 64 * 64)))
    }

    @Test func aChangeInTheVeryCornersIsSeen() {
        // The neighbourhood stops at the picture's edges, so a change there is looked at like any other.
        let plain = [UInt8](repeating: 200, count: 64 * 64)
        var dotted = plain
        for row in [0, 63] { for at in [0, 60] { for c in 0..<4 { dotted[row * 64 + at + c] = 40 } } }
        #expect(seen(plain, dotted))
        #expect(seen(dotted, plain))
    }

    @Test func moreStirringThanCanBeLookedThroughInTimeCountsAsSeen() {
        // A shimmer of one level over a whole screen: looking through all of it would hold up the app's next frame, so it is
        // taken as seen, which only leaves the video as long as it was recorded.
        let a = [UInt8](repeating: 100, count: 1024 * 200), b = [UInt8](repeating: 101, count: 1024 * 200)
        #expect(a.withUnsafeBytes { left in b.withUnsafeBytes { right in PictureChange.seen(left.baseAddress!, right.baseAddress!, rows: 200, used: 1024, stride: 1024) } })
    }

    @Test func theVideoEndsSoonAfterTheLastChangeThatCanBeSeen() {
        let judge = StillJudge()
        // A spring whose last visible swing was at 2.2 s, recorded to 3.7 s while it shimmered.
        #expect(abs(judge.end(recorded: 3.7, lastSeen: 2.2) - 2.5) < 0.001)
        // Never shorter than a recording may be, and never longer than what was recorded.
        #expect(judge.end(recorded: 1.5, lastSeen: 0) == judge.atLeast)
        #expect(judge.end(recorded: 4, lastSeen: 3.9) == 4)
        #expect(judge.end(recorded: 0.4, lastSeen: 0) == 0.4)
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

    @Test func aRecordingEndedBeforeItsLastPicturesPlaysOnlyUpToThere() async throws {
        let writer = try #require(ClipWriter(width: 64, height: 128))
        for i in 0..<30 {
            let buffer = try #require(writer.buffer())
            CVPixelBufferLockBaseAddress(buffer, [])
            memset(CVPixelBufferGetBaseAddress(buffer)!, Int32(i * 8), CVPixelBufferGetBytesPerRow(buffer) * CVPixelBufferGetHeight(buffer))
            CVPixelBufferUnlockBaseAddress(buffer, [])
            writer.append(buffer, at: Double(i) / 60)
        }
        let data = try #require(await writer.finish(at: 0.25))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("clip-test-\(UUID().uuidString).mp4")
        try data.write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let duration = try await AVURLAsset(url: file).load(.duration).seconds
        #expect(abs(duration - 0.25) < 0.02)
    }
}
#endif
