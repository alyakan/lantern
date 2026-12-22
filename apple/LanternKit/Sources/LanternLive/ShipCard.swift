import Foundation

// The Ship card on the lock screen: a release's progress, ending on a Publish that is only a link into the app. What it shows is what
// the Mac's pusher writes (src-tauri/src/remote/ship_live.rs `shown`): words the Mac made, never a command or what one printed. The
// keys below are that contract.

/// What a Ship card shows, as the Mac pushes it.
public struct ShipProps: Codable, Hashable, Sendable {
    /// "running", "ready", "published", "done", "failed", "stopped" or "ended". Anything else reads as running.
    public var phase: String
    public var title: String
    /// The step in progress, or the one that failed.
    public var step: String
    public var done: Int
    public var total: Int
    /// When the run began (seconds since 1970): the timer counts from it.
    public var since: Int
    /// A Mac release is built and shipped and waits for its publish.
    public var publish: Bool

    public init(phase: String, title: String, step: String, done: Int, total: Int, since: Int, publish: Bool) {
        self.phase = phase
        self.title = title
        self.step = step
        self.done = done
        self.total = total
        self.since = since
        self.publish = publish
    }
}

/// How a Ship card reads: its word, symbol and colour, whether it ticks, how far along it is, and whether it offers Publish.
public struct ShipLook: Equatable, Sendable {
    public var words: String
    public var symbol: String
    public var hue: CardHue
    public var timer: Bool
    public var steps: StepsLook?
    /// Publish shows only on a card the Mac said is ready, and that is still fresh: a stale card is not known to be ready, so the
    /// app (which asks the Mac) is where that is decided.
    public var canPublish: Bool
}

public func shipLook(_ p: ShipProps, stale: Bool) -> ShipLook {
    let steps: StepsLook? = p.total > 0 ? {
        let done = min(max(p.done, 0), p.total)
        return StepsLook(done: done, total: p.total, words: done >= p.total ? "All \(p.total) steps done" : "Step \(done + 1) of \(p.total)")
    }() : nil
    let (words, symbol, hue, timer): (String, String, CardHue, Bool) = switch p.phase {
    case "ready": ("Ready to publish", "checkmark.seal.fill", stale ? .stale : .needsYou, false)
    case "published": ("Published", "checkmark.circle.fill", .done, false)
    case "done": ("Done", "checkmark.circle.fill", .done, false)
    case "failed": ("Failed", "xmark.octagon.fill", .failed, false)
    case "stopped": ("Stopped", "stop.circle.fill", .stale, false)
    case "ended": ("Closed", "tray.fill", .stale, false)
    default: stale ? ("Not updating", "zzz", .stale, false) : ("Shipping", "shippingbox.fill", .working, true)
    }
    return ShipLook(words: words, symbol: symbol, hue: hue, timer: timer, steps: steps, canPublish: p.phase == "ready" && p.publish && !stale)
}

// MARK: - The link from the lock screen into the app

/// Where a Ship link goes: the project, and whether it asks to confirm a publish. It only ever opens a screen that asks; the tap
/// that follows, and Face ID, are what start anything.
public struct ShipLinkTarget: Equatable, Sendable {
    public var folder: String
    public var publish: Bool

    public init(folder: String, publish: Bool) {
        self.folder = folder
        self.publish = publish
    }
}

private let linkMax = 1000
private let unreserved = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")

/// `lantern://ship?folder=<project>[&publish=1]`: what the card's Publish opens.
public func shipLink(folder: String, publish: Bool) -> URL? {
    guard !folder.isEmpty, let encoded = folder.addingPercentEncoding(withAllowedCharacters: unreserved) else { return nil }
    return URL(string: "lantern://ship?folder=\(encoded)\(publish ? "&publish=1" : "")")
}

/// The target of a Ship link, or nil for any other URL (another host or scheme, a path, a key it doesn't know, a folder that is empty,
/// long or has a control character in it).
public func shipLinkTarget(_ url: URL) -> ShipLinkTarget? {
    guard url.scheme == "lantern", url.host == "ship", let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), parts.path.isEmpty else { return nil }
    let items = parts.queryItems ?? []
    guard Set(items.map(\.name)).count == items.count, items.allSatisfy({ ["folder", "publish"].contains($0.name) }) else { return nil }
    guard let folder = items.first(where: { $0.name == "folder" })?.value, !folder.isEmpty, folder.count <= linkMax, !folder.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
    switch items.first(where: { $0.name == "publish" })?.value {
    case nil: return ShipLinkTarget(folder: folder, publish: false)
    case "1": return ShipLinkTarget(folder: folder, publish: true)
    default: return nil
    }
}
