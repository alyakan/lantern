import AVFoundation
import SwiftUI

/// Plays a Knobs card's replay: the video the Mac checked, from a file only this app can read, muted, never from an address. The
/// file is deleted when another takes its place or the card goes; any left behind by an app that was stopped are swept away
/// before the first one of the next run.
@MainActor
@Observable
final class KnobClipPlayer {
    private(set) var player: AVPlayer?
    /// The first picture of the video is on screen: until then the still picture shows.
    private(set) var ready = false
    /// The video can't be played: the still picture it ends on takes its place.
    private(set) var failed = false
    @ObservationIgnored private var watching: NSKeyValueObservation?
    @ObservationIgnored private var file: URL?
    private static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("knob-clips", isDirectory: true)
    private static var swept = false

    /// Takes a new recording and plays it at `rate`. False when it can't be written down.
    func load(_ data: Data, rate: Float) -> Bool {
        if !Self.swept {
            Self.swept = true
            try? FileManager.default.removeItem(at: Self.folder)
        }
        let next = Self.folder.appendingPathComponent("\(UUID().uuidString).mp4")
        do {
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            try data.write(to: next, options: [.atomic, .completeFileProtection])
        } catch {
            return false
        }
        clear()
        // Nothing the file points to elsewhere is ever followed: its pictures are all inside it, or it doesn't play.
        let asset = AVURLAsset(url: next, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
        let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        player.isMuted = true
        player.actionAtItemEnd = .pause
        player.allowsExternalPlayback = false
        player.preventsDisplaySleepDuringVideoPlayback = false
        file = next
        self.player = player
        watching = player.currentItem?.observe(\.status) { [weak self] item, _ in
            guard item.status == .failed else { return }
            Task { @MainActor in self?.broke(player) }
        }
        player.playImmediately(atRate: rate)
        return true
    }

    /// From its start again, at once.
    func restart(rate: Float) {
        guard let player else { return }
        player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
        player.playImmediately(atRate: rate)
    }

    var stopped: Bool { player?.timeControlStatus == .paused }

    /// Goes to where the replay ends and stays there, so it is never left showing a frame from the middle.
    func finish() {
        guard let player, let end = player.currentItem?.duration, end.isNumeric, player.currentTime() < end else { return }
        player.pause()
        player.seek(to: end, toleranceBefore: .zero, toleranceAfter: .zero)
    }

    func shown(_ of: AVPlayer) {
        if of === player { ready = true }
    }

    private func broke(_ of: AVPlayer) {
        if of === player { failed = true }
    }

    func clear() {
        watching = nil
        player?.pause()
        player = nil
        ready = false
        failed = false
        if let file { try? FileManager.default.removeItem(at: file) }
        file = nil
    }
}

/// The video itself, drawn over the still picture in the same box. It says when its first picture is up.
struct KnobClipView: UIViewRepresentable {
    let player: AVPlayer
    let onReady: @MainActor () -> Void

    func makeUIView(context: Context) -> Surface {
        let view = Surface()
        view.isUserInteractionEnabled = false
        view.playerLayer.videoGravity = .resizeAspect
        view.playerLayer.player = player
        view.watch(onReady)
        return view
    }

    func updateUIView(_ view: Surface, context: Context) {
        guard view.playerLayer.player !== player else { return }
        view.playerLayer.player = player
        view.watch(onReady)
    }

    final class Surface: UIView {
        override static var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
        private var observation: NSKeyValueObservation?

        func watch(_ onReady: @escaping @MainActor () -> Void) {
            observation = playerLayer.observe(\.isReadyForDisplay, options: [.initial, .new]) { layer, _ in
                guard layer.isReadyForDisplay else { return }
                Task { @MainActor in onReady() }
            }
        }
    }
}
