import Foundation

// The picture viewer's rules, apart from its drawing: where a picture is fitted and how far it zooms, which of a card's pictures
// are loading or failed (one failing never marks the others), and what a failure says. The phone draws them (Lantern/Pictures).

/// The zoom levels of a picture in a viewer, as how many points one point of the picture takes on screen.
public struct ZoomStops: Equatable, Sendable {
    /// The whole picture visible.
    public var fit: Double
    /// One pixel of the picture to one pixel of the screen (a closer look when that isn't much closer than fit).
    public var full: Double
    /// As far as a pinch goes.
    public var most: Double
}

/// The zoom levels for a picture of `image` pixels shown in `container` points on a screen of `pixelsPerPoint`. A picture that is
/// already about as sharp as it gets when fitted still has a closer level (2.5 times fit), so a double tap always does something.
public func zoomStops(container: CGSize, image: CGSize, pixelsPerPoint: Double) -> ZoomStops? {
    guard container.width > 0, container.height > 0, image.width > 0, image.height > 0, pixelsPerPoint > 0 else { return nil }
    let fit = min(container.width / image.width, container.height / image.height)
    var full = 1 / pixelsPerPoint
    if full < fit * 1.25 { full = fit * 2.5 }
    return ZoomStops(fit: fit, full: full, most: max(full * 2, fit * 5))
}

/// Where a double tap goes: back to fit from anywhere zoomed in, else to the closer level.
public func doubleTapZoom(from current: Double, _ stops: ZoomStops) -> Double {
    current > stops.fit * 1.02 ? stops.fit : stops.full
}

/// Whether the picture is shown whole (a pager may then take a horizontal swipe; zoomed in, the swipe moves the picture).
public func isFitted(_ zoom: Double, _ stops: ZoomStops) -> Bool {
    zoom <= stops.fit * 1.02
}

/// A picture's width over its height for its placeholder, from the size the Mac gave it; a phone-screen shape when it is unknown.
public func pictureAspect(_ size: CGSize) -> Double {
    guard size.width > 0, size.height > 0 else { return 9.0 / 19.5 }
    return size.width / size.height
}

public enum PictureState: Equatable, Sendable {
    case loading
    case loaded
    /// With what to tell the user.
    case failed(String)
}

/// Where each of a card's pictures stands. Each is its own: a failure of one never marks another, and a failed one can be asked for
/// again, by hand or when the connection comes back.
public struct PictureLoads: Equatable, Sendable {
    public private(set) var states: [Int: PictureState]

    public init(count: Int) {
        states = Dictionary(uniqueKeysWithValues: (0 ..< max(0, count)).map { ($0, PictureState.loading) })
    }

    public subscript(index: Int) -> PictureState {
        states[index] ?? .loading
    }

    public mutating func loaded(_ index: Int) {
        if states[index] != nil { states[index] = .loaded }
    }

    public mutating func failed(_ index: Int, _ words: String) {
        if states[index] != nil, states[index] != .loaded { states[index] = .failed(words) }
    }

    /// Puts a failed picture back to loading; false when it isn't a failed one (nothing to ask for).
    public mutating func retry(_ index: Int) -> Bool {
        guard case .failed = states[index] else { return false }
        states[index] = .loading
        return true
    }

    /// The pictures to ask for again, in order: every failed one.
    public var failedIndices: [Int] {
        states.compactMap { index, state in if case .failed = state { index } else { nil } }.sorted()
    }
}

/// What a failed picture says, one line. `message` is what the failure said; only the two cases the user can act on are named.
public func pictureFailureWords(_ message: String) -> String {
    if message.contains("Update Lantern") { return message }
    if message.localizedCaseInsensitiveContains("connect") { return "Your Mac isn't connected right now." }
    return "This picture didn't load."
}

/// "2 of 3", for the viewer's title.
public func pictureCount(_ index: Int, of count: Int) -> String {
    "\(index + 1) of \(count)"
}

/// What the viewer opens on when one picture of a row is tapped: the pictures the row draws, in its order, at the one tapped. Nil
/// when the tapped one isn't among them.
public struct PictureSet: Equatable, Sendable {
    public let ids: [String]
    public let start: Int

    public init?(row: [String], tapped: String) {
        guard let start = row.firstIndex(of: tapped) else { return nil }
        ids = row
        self.start = start
    }
}
