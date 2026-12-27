/// How tall a widget's card stands. While the widget is written it holds one height and shows none of it: half a page is cut
/// mid-line and moves about as the rest arrives. Written to its end, it takes its own height, known from being drawn (or from
/// having been drawn before), and never anything in between.
public struct WidgetStand: Equatable, Sendable {
    /// The card of a widget whose height nobody knows yet.
    public static let unknown = 120.0

    public var height: Double

    /// `written`: all of the widget is here. `known`: how tall it has stood when drawn, or 0 when it never was.
    public init(written: Bool, known: Double) {
        height = written && known > 0 ? known : Self.unknown
    }
}

/// The heights widgets have stood at, the latest `limit` of them, so one opened again is its own size from the first moment.
/// The keys say what was drawn and at what text size without saying it (the app makes them by hashing).
public struct WidgetHeights: Codable, Equatable, Sendable {
    public let limit: Int
    /// The one kept longest ago first.
    private var keys: [String] = []
    private var heights: [String: Double] = [:]

    public init(limit: Int) {
        self.limit = limit
    }

    public func height(for key: String) -> Double? {
        heights[key]
    }

    public mutating func keep(_ height: Double, for key: String) {
        keys.removeAll { $0 == key }
        keys.append(key)
        heights[key] = height
        while keys.count > max(limit, 0) { heights[keys.removeFirst()] = nil }
    }
}
