#if DEBUG
import AVFoundation
import Foundation
import os
#if canImport(UIKit)
import UIKit
#endif

/// When a recording may stop. The screen is still for half a second, but only once the animation has been seen to move: one may
/// start after a delay, or pause between two steps. A screen that never moves ends the recording after a second and a half, and
/// nothing records longer than four seconds.
struct StillJudge {
    var stillFor = 0.5
    var atLeast = 0.6
    var atMost = 4.0
    /// Changes this early are the replay putting the screen back to its start, not yet the animation.
    var opening = 0.15
    /// How long a first movement is waited for.
    var waitForMotion = 1.5
    /// How long the video goes on past the last change large enough to see.
    var tail = 0.3
    private var lastChange = 0.0
    private var moved = false

    /// Where the video ends: soon after the last change the eye could find (`PictureChange.seen`), though the recording went on
    /// while anything at all still stirred, such as a spring's last shimmer of up to a pixel. Never past what was recorded,
    /// nor shorter than `atLeast`.
    func end(recorded: Double, lastSeen: Double) -> Double { min(recorded, max(atLeast, lastSeen + tail)) }

    /// `time` is seconds since the recording began; `changed` whether the screen has moved since the last picture it moved in.
    mutating func done(at time: Double, changed: Bool) -> Bool {
        if changed {
            lastChange = time
            if time > opening { moved = true }
        }
        if time >= atMost { return true }
        return time >= (moved ? atLeast : waitForMotion) && time - lastChange >= stillFor
    }
}

/// How often to take a picture: at every refresh (60 a second), or at every other one when a picture is expensive, so the app
/// keeps time to draw its own animation. Never fewer than 30 a second.
struct CapturePace {
    static let fastest = 1.0 / 60
    static let slowest = 1.0 / 30
    private(set) var cost = 0.0

    mutating func took(_ seconds: Double) { cost = cost == 0 ? seconds : cost * 0.7 + seconds * 0.3 }

    func due(since: Double) -> Bool {
        // Half a refresh of slack, as the refreshes never fall exactly where the sum says; never so much that a screen refreshing
        // faster than 60 a second gives more pictures than that.
        since >= max(min(max(cost * 2, Self.fastest), Self.slowest) - Self.fastest / 2, Self.fastest * 0.8)
    }
}

enum PictureChange {
    /// The share (0 to 1) of pictures' pixels that are plainly not the same, looking at every other one each way. Used to tell
    /// whether the quick way of drawing shows what the screen does.
    static func mismatch(_ a: UnsafeRawPointer, _ b: UnsafeRawPointer, width: Int, height: Int, stride: Int) -> Double {
        var looked = 0, off = 0
        for y in Swift.stride(from: 0, to: height, by: 2) {
            let left = a + y * stride, right = b + y * stride
            for x in Swift.stride(from: 0, to: width, by: 2) {
                looked += 1
                for c in 0..<3 {
                    let one = left.load(fromByteOffset: x * 4 + c, as: UInt8.self), two = right.load(fromByteOffset: x * 4 + c, as: UInt8.self)
                    if one > two ? one - two > 40 : two - one > 40 { off += 1; break }
                }
            }
        }
        return looked == 0 ? 1 : Double(off) / Double(looked)
    }

    /// Whether two pictures (rows of `used` bytes, `stride` apart) differ by more than the noise of a settling animation's last
    /// sub-pixel. Rows that are the same are passed over at once: this runs in a Debug build, between two frames.
    static func differs(_ a: UnsafeRawPointer, _ b: UnsafeRawPointer, rows: Int, used: Int, stride: Int) -> Bool {
        var changedRows = 0
        var off = 0
        for y in 0..<rows {
            let left = a + y * stride, right = b + y * stride
            if memcmp(left, right, used) == 0 { continue }
            changedRows += 1
            // Something that touches many rows is no last sub-pixel.
            if changedRows > 40 { return true }
            for x in 0..<used {
                let one = left.load(fromByteOffset: x, as: UInt8.self), two = right.load(fromByteOffset: x, as: UInt8.self)
                if one > two ? one - two > 6 : two - one > 6 {
                    off += 1
                    if off > 12 { return true }
                }
            }
        }
        return false
    }

    /// Whether one picture shows something the other doesn't have within a pixel of it: a movement of more than a pixel, or a
    /// change of shade. A shift of up to a pixel redraws the edges it crosses, by a lot where they are sharp, and is not
    /// seen. Told both ways, so a hairline that goes is seen as much as one that comes.
    ///
    /// Only the runs of bytes that differ are looked through, and only so many of them, so that it keeps up with the pictures in
    /// a Debug build: more stirring than that is taken as seen, which leaves the video as long as it was recorded.
    static func seen(_ a: UnsafeRawPointer, _ b: UnsafeRawPointer, rows: Int, used: Int, stride: Int) -> Bool {
        var off = 0, looked = 0
        for y in 0..<rows {
            let left = a + y * stride, right = b + y * stride
            if memcmp(left, right, used) == 0 { continue }
            for start in Swift.stride(from: 0, to: used, by: 16) {
                let end = min(start + 16, used)
                if memcmp(left + start, right + start, end - start) == 0 { continue }
                looked += 1
                if looked > 4_000 { return true }
                for x in start..<end {
                    let one = left.load(fromByteOffset: x, as: UInt8.self), two = right.load(fromByteOffset: x, as: UInt8.self)
                    if one > two ? one - two <= 6 : two - one <= 6 { continue }
                    if around(b, x: x, y: y, rows: rows, used: used, stride: stride, holds: one), around(a, x: x, y: y, rows: rows, used: used, stride: stride, holds: two) { continue }
                    off += 1
                    if off > 12 { return true }
                }
            }
        }
        return false
    }

    /// Whether `value` lies among what `picture` holds around byte `x` of row `y` (that pixel and its neighbours, the same
    /// colour of each), give or take the noise.
    private static func around(_ picture: UnsafeRawPointer, x: Int, y: Int, rows: Int, used: Int, stride: Int, holds value: UInt8) -> Bool {
        var low = UInt8.max, high = UInt8.min
        for row in max(0, y - 1)...min(rows - 1, y + 1) {
            for at in Swift.stride(from: x - 4, through: x + 4, by: 4) where at >= 0 && at < used {
                let found = picture.load(fromByteOffset: row * stride + at, as: UInt8.self)
                low = min(low, found)
                high = max(high, found)
            }
        }
        return Int(value) >= Int(low) - 6 && Int(value) <= Int(high) + 6
    }
}

/// Whether the screen has moved, told against the last picture that counted as a movement rather than the one just before, so a
/// slow or faint change adds up until it shows.
struct ChangeWatch {
    /// Held on to, so the writer's pool can't hand it out to be drawn over.
    private var reference: CVPixelBuffer?
    /// Only what the eye could see counts (`PictureChange.seen`): for where the video ends, never for when to stop.
    private let seenOnly: Bool

    init(seenOnly: Bool = false) { self.seenOnly = seenOnly }

    mutating func changed(_ now: CVPixelBuffer) -> Bool {
        guard let before = reference else {
            reference = now
            return true
        }
        CVPixelBufferLockBaseAddress(before, .readOnly)
        CVPixelBufferLockBaseAddress(now, .readOnly)
        defer {
            CVPixelBufferUnlockBaseAddress(now, .readOnly)
            CVPixelBufferUnlockBaseAddress(before, .readOnly)
        }
        guard let a = CVPixelBufferGetBaseAddress(before), let b = CVPixelBufferGetBaseAddress(now) else { return true }
        let compare = seenOnly ? PictureChange.seen : PictureChange.differs
        let moved = compare(a, b, CVPixelBufferGetHeight(now), CVPixelBufferGetWidth(now) * 4, CVPixelBufferGetBytesPerRow(now))
        if moved { reference = now }
        return moved
    }
}

/// Looks for changes the eye could find while the recording goes on, off the main thread: there it would cost a busy screen
/// pictures. It only reads what it is handed, and holds it until it has.
final class Eye: @unchecked Sendable {
    private let queue = DispatchQueue(label: "lantern.tweaks.eye", qos: .userInitiated)
    // Both are the queue's alone.
    private var watch = ChangeWatch(seenOnly: true)
    private var last = 0.0

    func look(_ picture: CVPixelBuffer, at time: Double) {
        nonisolated(unsafe) let picture = picture
        queue.async { if self.watch.changed(picture) { self.last = time } }
    }

    /// When the last change that can be seen was, once everything handed over has been looked at.
    func lastSeen() -> Double { queue.sync { last } }
}

/// Writes pictures into a short H.264 mp4 as they are taken, each at the time it was taken, so a picture that was missed never
/// changes the speed of what plays. The file is in the app's own temporary folder and is gone once it has been read.
final class ClipWriter: @unchecked Sendable {
    let width: Int
    let height: Int
    private let file: URL
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    /// Appending may make the encoder wait; it waits here, not on the thread that draws the app.
    private let queue = DispatchQueue(label: "lantern.tweaks.clip", qos: .userInitiated)
    private let written = OSAllocatedUnfairLock(initialState: 0)

    /// `wide`: the pictures are in Display P3 (a wide-colour screen drawn as it is), not sRGB.
    init?(width: Int, height: Int, wide: Bool = false, bitRate: Int = 1_400_000) {
        self.width = width
        self.height = height
        file = FileManager.default.temporaryDirectory.appendingPathComponent("lantern-tweaks-\(UUID().uuidString).mp4")
        guard let writer = try? AVAssetWriter(outputURL: file, fileType: .mp4) else { return nil }
        self.writer = writer
        input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: wide ? AVVideoColorPrimaries_P3_D65 : AVVideoColorPrimaries_ITU_R_709_2,
                // The pictures' own curve, so a player shows the colours the app drew: tagged 709, an orange comes out yellower.
                AVVideoTransferFunctionKey: kCVImageBufferTransferFunction_sRGB as String,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitRate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoAllowFrameReorderingKey: false,
                AVVideoMaxKeyFrameIntervalKey: 300,
                AVVideoExpectedSourceFrameRateKey: 60,
            ],
        ])
        input.expectsMediaDataInRealTime = true
        adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height,
        ])
        // The moov first, so a player can start on the first bytes it has.
        writer.shouldOptimizeForNetworkUse = true
        guard writer.canAdd(input) else { return nil }
        writer.add(input)
        guard writer.startWriting() else { return nil }
        writer.startSession(atSourceTime: .zero)
    }

    /// Opaque black all over (the buffer is locked by the caller), so nothing of the picture it held last shows through where
    /// the window is see-through.
    static func blank(_ buffer: CVPixelBuffer) {
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return }
        // Blue, green, red, alpha, as they lie in memory.
        var black = UInt32(0xFF00_0000).littleEndian
        memset_pattern4(base, &black, CVPixelBufferGetBytesPerRow(buffer) * CVPixelBufferGetHeight(buffer))
    }

    /// A picture to draw into: BGRA, the writer's own size.
    func buffer() -> CVPixelBuffer? {
        guard let pool = adaptor.pixelBufferPool else { return nil }
        var out: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &out)
        return out
    }

    private struct Picture: @unchecked Sendable { let buffer: CVPixelBuffer }

    func append(_ buffer: CVPixelBuffer, at seconds: Double) {
        let picture = Picture(buffer: buffer)
        queue.async { [self] in
            guard writer.status == .writing, input.isReadyForMoreMediaData else { return }
            if adaptor.append(picture.buffer, withPresentationTime: Self.time(seconds)) { written.withLock { $0 += 1 } }
        }
    }

    /// Ends the recording at `seconds` (the last picture stays until then) and gives the file's bytes.
    func finish(at seconds: Double) async -> Data? {
        await withCheckedContinuation { done in
            queue.async { [self] in
                guard writer.status == .writing, written.withLock({ $0 }) > 0 else {
                    cancelNow()
                    done.resume(returning: nil)
                    return
                }
                input.markAsFinished()
                writer.endSession(atSourceTime: Self.time(seconds))
                writer.finishWriting { [self] in
                    let data = writer.status == .completed ? try? Data(contentsOf: file) : nil
                    try? FileManager.default.removeItem(at: file)
                    done.resume(returning: data)
                }
            }
        }
    }

    func cancel() { queue.async { [self] in cancelNow() } }

    private func cancelNow() {
        if writer.status == .writing { writer.cancelWriting() }
        try? FileManager.default.removeItem(at: file)
    }

    private static func time(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: 60_000) }
}

/// A recording of the app's screen while an animation replayed.
struct TweakClip {
    let video: Data
    /// The last picture, as the video ends on it: what stays on show once it has played.
    let still: Data
    let width: Int
    let height: Int
    let duration: Double
    /// How it went: pictures taken, the longest wait between two, the longest wait between two refreshes of the app's own screen
    /// while recording (the app stuttering), and what a picture cost.
    let stats: [String: Any]
}

#if canImport(UIKit)
/// Records the app's key window while its animation replays: a picture at each refresh, until the animation has been seen and
/// the screen has been still for a moment (see `StillJudge`). Only what the app draws, in the app's own process.
///
/// There are two ways to draw the window. Its layers, as they are on screen this instant (`presentation().render(in:)`), cost
/// about a millisecond, so the app keeps its own 60 a second; but that leaves out masks, filters, blurs, glass and 3D turns.
/// The screen itself (`drawHierarchy`) has everything, and costs tens of milliseconds at this size. So the layers are used
/// when they show what the screen shows (looked at before and after, and no such layer appears meanwhile), and the screen is
/// drawn, smaller, when they don't.
@MainActor
final class TweakRecorder: NSObject {
    /// The longest side of the video, in pixels; the screen way goes no smaller than the least.
    static let side: CGFloat = 900
    static let leastSide: CGFloat = 600
    /// What a picture may cost the screen way before it is made smaller.
    static let budget = 0.012
    /// One at a time: a second one while this one runs would cost the app its frames, and film a replay that isn't its own.
    private(set) static var busy = false

    private enum Way { case layers, screen }
    private enum Outcome { case clip(TweakClip), missed, failed }

    private let window: UIWindow
    private let writer: ClipWriter
    private let way: Way
    private let space: CGColorSpace
    private var link: CADisplayLink?
    private var done: CheckedContinuation<Void, Never>?
    private var judge = StillJudge()
    private var watch = ChangeWatch()
    /// Watches beside `watch` for changes the eye could find, to end the video by.
    private let eye = Eye()
    private var pace = CapturePace()
    private var previous: CVPixelBuffer?
    private var missed = false
    private var began = 0.0
    private var last = 0.0
    private var end = 0.0
    private var lastTick = 0.0
    private var count = 0
    private var longestGap = 0.0
    private var longestTick = 0.0
    private var costTotal = 0.0
    private var costMax = 0.0

    private init?(window: UIWindow, way: Way, side: CGFloat) {
        let size = window.bounds.size
        let scale = min(window.screen.scale, side / max(size.width, size.height))
        // H.264 takes even sizes.
        let width = Int(size.width * scale) / 2 * 2, height = Int(size.height * scale) / 2 * 2
        // The screen way draws a wide-colour screen in its own colours, which also saves converting every pixel.
        let wide = way == .screen && window.traitCollection.displayGamut == .P3
        guard width > 1, height > 1, let writer = ClipWriter(width: width, height: height, wide: wide),
              let space = CGColorSpace(name: wide ? CGColorSpace.displayP3 : CGColorSpace.sRGB) else { return nil }
        self.window = window
        self.writer = writer
        self.way = way
        self.space = space
    }

    static func record(replay: () -> Void) async -> TweakClip? {
        guard !busy, let window = TweakShot.window(), window.bounds.width > 0, window.bounds.height > 0 else { return nil }
        busy = true
        defer { busy = false }
        let (same, cost) = look(at: window)
        if same, let quick = TweakRecorder(window: window, way: .layers, side: side) {
            switch await quick.run(replay: replay) {
            case .clip(let clip): return clip
            case .failed: return nil
            case .missed: break
            }
        }
        // Smaller where a picture is dear: what it costs goes with how many pixels it has.
        let fits = cost > budget ? side * CGFloat((budget / cost).squareRoot()) : side
        guard let faithful = TweakRecorder(window: window, way: .screen, side: max(fits, leastSide)), case .clip(let clip) = await faithful.run(replay: replay) else { return nil }
        return clip
    }

    /// Whether the window's layers, drawn the quick way, show what the screen shows now, and what drawing the screen costs.
    private static func look(at window: UIWindow) -> (same: Bool, cost: Double) {
        guard let quick = TweakRecorder(window: window, way: .layers, side: side), let screen = TweakRecorder(window: window, way: .layers, side: side),
              let one = quick.writer.buffer(), let two = screen.writer.buffer() else { return (false, 0.1) }
        defer { quick.writer.cancel(); screen.writer.cancel() }
        guard quick.draw(into: one, way: .layers) else { return (false, 0.1) }
        // Twice, timing the second: the first draw of a screen pays for setting up.
        _ = screen.draw(into: two, way: .screen)
        let started = CACurrentMediaTime()
        guard screen.draw(into: two, way: .screen) else { return (false, 0.1) }
        let cost = CACurrentMediaTime() - started
        return (!hasUndrawable(window.layer) && same(one, two), cost)
    }

    /// Whether two pictures show the same thing, but for edges.
    private static func same(_ one: CVPixelBuffer, _ two: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(one, .readOnly)
        CVPixelBufferLockBaseAddress(two, .readOnly)
        defer {
            CVPixelBufferUnlockBaseAddress(two, .readOnly)
            CVPixelBufferUnlockBaseAddress(one, .readOnly)
        }
        guard let a = CVPixelBufferGetBaseAddress(one), let b = CVPixelBufferGetBaseAddress(two) else { return false }
        return PictureChange.mismatch(a, b, width: CVPixelBufferGetWidth(one), height: CVPixelBufferGetHeight(one), stride: CVPixelBufferGetBytesPerRow(one)) < 0.004
    }

    /// Whether any layer on show is one the quick way draws wrongly: masked, filtered, turned out of the plane, or drawn by the
    /// GPU or a video.
    private static func hasUndrawable(_ layer: CALayer, depth: Int = 0) -> Bool {
        if layer.isHidden || layer.opacity == 0 { return false }
        if layer.mask != nil || !(layer.filters ?? []).isEmpty || !(layer.backgroundFilters ?? []).isEmpty || layer.compositingFilter != nil { return true }
        if !CATransform3DIsAffine(layer.transform) || layer is CAMetalLayer || layer is AVPlayerLayer { return true }
        guard depth < 64 else { return false }
        return (layer.sublayers ?? []).contains { hasUndrawable($0, depth: depth + 1) }
    }

    private func run(replay: () -> Void) async -> Outcome {
        began = CACurrentMediaTime()
        // The screen as it was, then the replay.
        guard take(at: 0), let first = previous else { writer.cancel(); return .failed }
        _ = watch.changed(first)
        eye.look(first, at: 0)
        replay()
        // An app sent to the background gets no refreshes: the recording still ends.
        let patience = Task { [weak self] in
            try? await Task.sleep(for: .seconds(StillJudge().atMost + 1))
            guard !Task.isCancelled else { return }
            self?.stop()
        }
        await withCheckedContinuation { continuation in
            done = continuation
            let link = CADisplayLink(target: self, selector: #selector(tick))
            link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
            link.add(to: .main, forMode: .common)
            self.link = link
        }
        patience.cancel()
        // What settled on screen is checked too: something the quick way can't draw may have come with the animation.
        if way == .layers, !missed { missed = !settledAsShown() }
        if missed { writer.cancel(); return .missed }
        // What stirred after the last change that can be seen is cut from the video; the still is the screen as it ended.
        let duration = judge.end(recorded: max(end, last) + CapturePace.fastest, lastSeen: eye.lastSeen())
        guard let video = await writer.finish(at: duration), let still = jpeg() else { return .failed }
        let stats: [String: Any] = [
            "drawn": way == .layers ? "layers" : "screen",
            "frames": count, "longest_gap_ms": Int((longestGap * 1000).rounded()), "longest_tick_ms": Int((longestTick * 1000).rounded()),
            "capture_ms_avg": (costTotal / Double(max(1, count)) * 10_000).rounded() / 10, "capture_ms_max": (costMax * 10_000).rounded() / 10,
        ]
        return .clip(TweakClip(video: video, still: still, width: writer.width, height: writer.height, duration: duration, stats: stats))
    }

    private func settledAsShown() -> Bool {
        guard let shown = previous, let screen = writer.buffer(), draw(into: screen, way: .screen) else { return false }
        return Self.same(shown, screen)
    }

    @objc private func tick(_ link: CADisplayLink) {
        let time = link.timestamp - began
        if lastTick > 0 { longestTick = max(longestTick, link.timestamp - lastTick) }
        lastTick = link.timestamp
        if time >= judge.atMost { end = judge.atMost; stop(); return }
        guard time > last, pace.due(since: time - last) else { return }
        if way == .layers, Self.hasUndrawable(window.layer) { missed = true; stop(); return }
        guard take(at: time), let now = previous else { stop(); return }
        eye.look(now, at: time)
        if judge.done(at: time, changed: watch.changed(now)) { end = time; stop() }
    }

    private func stop() {
        link?.invalidate()
        link = nil
        done?.resume()
        done = nil
    }

    /// Draws the window into a picture of the video.
    private func draw(into buffer: CVPixelBuffer, way: Way) -> Bool {
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        ClipWriter.blank(buffer)
        guard let context = context(buffer) else { return false }
        context.translateBy(x: 0, y: CGFloat(writer.height))
        switch way {
        case .layers:
            guard let shown = window.layer.presentation() else { return false }
            context.scaleBy(x: CGFloat(writer.width) / window.bounds.width, y: -CGFloat(writer.height) / window.bounds.height)
            shown.render(in: context)
            return true
        case .screen:
            context.scaleBy(x: 1, y: -1)
            UIGraphicsPushContext(context)
            defer { UIGraphicsPopContext() }
            // Not after screen updates: an animation in flight is drawn where it is now, which is the point.
            return window.drawHierarchy(in: CGRect(x: 0, y: 0, width: writer.width, height: writer.height), afterScreenUpdates: false)
        }
    }

    /// Takes the next picture and hands it to the writer.
    private func take(at time: Double) -> Bool {
        let started = CACurrentMediaTime()
        guard let buffer = writer.buffer(), draw(into: buffer, way: way) else { return false }
        let cost = CACurrentMediaTime() - started
        pace.took(cost)
        costTotal += cost
        costMax = max(costMax, cost)
        if count > 0 { longestGap = max(longestGap, time - last) }
        count += 1
        last = time
        previous = buffer
        writer.append(buffer, at: time)
        return true
    }

    private func context(_ buffer: CVPixelBuffer) -> CGContext? {
        CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer), bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: space, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    }

    private func jpeg() -> Data? {
        guard let buffer = previous else { return nil }
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let image = context(buffer)?.makeImage() else { return nil }
        return UIImage(cgImage: image).jpegData(compressionQuality: 0.7)
    }
}
#endif
#endif
