#if DEBUG
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// A picture of the app's own screen for Lantern's Knobs card, so the card can show what the app looks like where the person is
/// tuning (on a phone, away from the Simulator). It reads only what the app draws, in the app's own process; nothing leaves the
/// connection Lantern signed in on.
@MainActor
enum TweakShot {
    /// The longest side of a picture, in pixels: enough to see an animation, small enough to cross the connection in a few of them.
    static let sideMax: CGFloat = 720
    static let framesMax = 16
    static let everyMax = 300
    /// All the pictures of one film together, in base64: a busy screen gives fewer pictures, not a reply too large to cross.
    static let filmBytesMax = 1_200_000

    #if canImport(UIKit)
    /// The app's key window, or nil where it has none to draw.
    static func window() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first
    }
    #endif

    /// The key window as a JPEG, or nil where there is no window to draw (or no UIKit).
    static func jpeg(side: CGFloat = sideMax) -> Data? {
        #if canImport(UIKit)
        guard let window = window() else { return nil }
        let size = window.bounds.size
        guard size.width > 0, size.height > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = min(1, side / max(size.width, size.height))
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            // Not after screen updates: an animation in flight is drawn where it is now, which is the point.
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
        }
        return image.jpegData(compressionQuality: 0.6)
        #else
        return nil
        #endif
    }

    /// Plays the animation again and takes `frames` pictures, one every `everyMs`, as it plays. Each says how long after the replay it was.
    static func film(frames: Int, everyMs: Int, replay: () -> Void) async -> [[String: Any]]? {
        let count = min(max(frames, 1), framesMax)
        let gap = min(max(everyMs, 20), everyMax)
        let start = ContinuousClock.now
        replay()
        var out: [[String: Any]] = []
        var bytes = 0
        for i in 0..<count {
            guard let data = jpeg(side: 560) else { return nil }
            let at = start.duration(to: .now)
            let ms = Int(at.components.seconds * 1000) + Int(at.components.attoseconds / 1_000_000_000_000_000)
            let picture = data.base64EncodedString()
            if bytes + picture.utf8.count > filmBytesMax, !out.isEmpty { break }
            bytes += picture.utf8.count
            out.append(["image": picture, "at_ms": ms])
            if i < count - 1 { try? await Task.sleep(for: .milliseconds(gap)) }
        }
        return out
    }
}
#endif
