/// Which widgets are live, at most `limit` of them: those on screen, the latest to come first, and then, while there is room,
/// ones scrolled away, so what was done in them is still there. The rest are pictures, the next few in the same order; the
/// rest of those are only their height.
public struct LiveWidgets: Equatable, Sendable {
    public let limit: Int
    /// Every widget that has been on screen, the latest to come or be touched first.
    private var order: [String] = []
    /// The views that have each of those on screen: the chat's row, a page over the chat.
    private var onScreen: [String: Set<String>] = [:]

    public init(limit: Int) {
        self.limit = limit
    }

    public var live: [String] {
        Array(ranked.prefix(limit))
    }

    /// Of those that aren't live, the ones that keep their picture.
    public func pictured(most: Int) -> [String] {
        Array(ranked.dropFirst(limit).prefix(most))
    }

    /// Whether any view of it is on screen.
    public func shows(_ key: String) -> Bool {
        onScreen[key] != nil
    }

    /// Those on screen, then those scrolled away.
    private var ranked: [String] {
        order.filter { onScreen[$0] != nil } + order.filter { onScreen[$0] == nil }
    }

    /// `holder` says which view of it: it is on screen while any of its views is.
    public mutating func appeared(_ key: String, by holder: String = "") {
        onScreen[key, default: []].insert(holder)
        front(key)
    }

    public mutating func left(_ key: String, by holder: String = "") {
        onScreen[key]?.remove(holder)
        if onScreen[key]?.isEmpty == true { onScreen[key] = nil }
    }

    public mutating func touched(_ key: String) {
        front(key)
    }

    private mutating func front(_ key: String) {
        order.removeAll { $0 == key }
        order.insert(key, at: 0)
    }
}
