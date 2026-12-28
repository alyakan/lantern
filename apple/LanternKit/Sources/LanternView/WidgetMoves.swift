/// One thing a person did in a widget: where in its page (which child of which, from the body down) and what.
public struct WidgetMove: Equatable, Sendable {
    public enum Kind: String, Sendable {
        /// A field or a slider was given a value.
        case set
        /// A box was ticked or cleared ("1" or "0").
        case check
        /// Something was pressed.
        case press
    }

    public var path: [Int]
    public var kind: Kind
    public var value: String

    public init(path: [Int], kind: Kind, value: String) {
        self.path = path
        self.kind = kind
        self.value = value
    }

    /// As the box's script posts it. A widget's page is a stranger's, so anything out of bounds is no move.
    public init?(posted: [String: Any]) {
        guard let path = posted["path"] as? [Int], path.count <= 64, path.allSatisfy({ (0 ..< 10000).contains($0) }),
              let kind = (posted["kind"] as? String).flatMap(Kind.init) else { return nil }
        let value = posted["value"] as? String ?? ""
        guard value.utf16.count <= 500 else { return nil }
        self.init(path: path, kind: kind, value: value)
    }
}

/// What was done in a widget, in order, to be done again when its page is drawn afresh. Kept in memory only.
public struct WidgetMoves: Equatable, Sendable {
    public static let most = 200
    public private(set) var all: [WidgetMove] = []
    /// One done couldn't be kept, so doing the others again would show what was never there: none is kept from then on.
    public private(set) var lost = false

    public init() {}

    public mutating func lose() {
        lost = true
        all = []
    }

    public mutating func add(_ move: WidgetMove) {
        guard !lost else { return }
        // A slider being dragged says many values: only where it came to rest is kept.
        if move.kind != .press, let last = all.last, last.kind == move.kind, last.path == move.path {
            all[all.count - 1] = move
        } else {
            all.append(move)
            if all.count > Self.most { lose() }
        }
    }
}
