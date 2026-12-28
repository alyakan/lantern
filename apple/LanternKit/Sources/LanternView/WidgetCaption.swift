/// What Lantern says over a view, outside what the view draws. A view that runs script is always named as one, in
/// Lantern's word before Claude's title: whatever it draws, it isn't one of Lantern's own cards.
public struct WidgetCaption: Equatable, Sendable {
    public static let live = "Live view"

    public var title: String
    public var runs: Bool

    public init(title: String, runs: Bool) {
        self.title = title
        self.runs = runs
    }

    /// What is written, in order; none when there is nothing to say.
    public var words: [String] {
        (runs ? [Self.live] : []) + (title.isEmpty ? [] : [title])
    }

    /// The same, to be heard.
    public var spoken: String {
        let what = runs ? Self.live : "Widget"
        return title.isEmpty ? what : "\(what), \(title)"
    }
}
