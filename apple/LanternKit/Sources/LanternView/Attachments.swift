// Photos attached to a message: how many, and how small they are made before they go (mobile/src/view/attachments.ts and
// platformImages.ts's LADDER). The squeezing itself is UIKit's, in the app; the numbers are here, tested.

/// How many pictures one message may carry (the Mac refuses more: protocol.rs IMAGES_MAX).
public let maxImages = 4
/// The longest side a picture is sent at, in pixels: what Claude reads best, and small enough to go in a moment.
public let imageLongEdge = 1568
/// The most one picture may weigh once made small, in bytes: four stay inside the 5 MB the Mac takes (IMAGES_TOTAL_MAX).
public let imageBytes = 1_200_000

/// How hard a picture is squeezed, in turn, until it weighs little enough: its longest side and JPEG quality.
public let squeezeLadder: [(edge: Int, quality: Double)] = [(imageLongEdge, 0.8), (imageLongEdge, 0.6), (imageLongEdge, 0.4), (1024, 0.5)]

public struct PixelSize: Equatable, Sendable {
    public var width: Int
    public var height: Int
    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

/// The size to shrink a picture to so its longest side is `max`, keeping its shape; nil when it is that small already (a
/// picture is never made bigger) or has no size.
public func fitLongEdge(width: Double, height: Double, max: Int = imageLongEdge) -> PixelSize? {
    let long = Swift.max(width, height)
    guard long > Double(max), width > 0, height > 0 else { return nil }
    let scale = Double(max) / long
    return PixelSize(width: Swift.max(1, Int((width * scale).rounded())), height: Swift.max(1, Int((height * scale).rounded())))
}

/// "1 photo", "3 photos".
public func photosLabel(_ n: Int) -> String { n == 1 ? "1 photo" : "\(n) photos" }

/// How many more may be attached.
public func photoRoom(attached: Int) -> Int { Swift.max(0, maxImages - attached) }
