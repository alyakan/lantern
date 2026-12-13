import LanternSync

/// A chat that comes in pages (a long one opened, or one caught up on after a long time away) is drawn once, when it is whole:
/// until then what was shown stays (nothing, the first time). Drawn page by page it was laid out again with each one and
/// flashed, and a chat caught up on was cut back to its oldest page before it grew again. What this phone sends meanwhile
/// shows at once. Pages that stop coming (none for `stallMs`) don't hold the chat back for ever: what came is drawn, and the
/// next page holds it again (ChatScreen.tsx's `holding`).
public struct PageHold: Sendable {
    public static let stallMs = 15_000

    /// What was last drawn.
    private var settled: [Item] = []
    /// The pages as they last came, and when they did.
    private var pages: [Item]?
    private var pagesAt = 0
    public private(set) var holding = false

    public init() {}

    /// What to draw of `view` at `now` (ms).
    public mutating func items(_ view: ChatView, now: Int) -> [Item] {
        guard view.resetting else {
            holding = false
            pages = nil
            settled = view.items
            return settled
        }
        if pages != view.items {
            pages = view.items
            pagesAt = now
        }
        if now - pagesAt >= Self.stallMs {
            holding = false
            settled = view.items
            return settled
        }
        holding = true
        let mine = view.items.filter { item in
            guard case let .user(u) = item, u.sending || u.held || u.failed != nil else { return false }
            return !settled.contains { if case let .user(h) = $0 { h.id == u.id } else { false } }
        }
        return settled + mine
    }
}
