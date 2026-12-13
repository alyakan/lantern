/// Corner radii, from styles.css: the calm chat's soft shapes.
public enum Radius {
    /// Your message bubble (--radius-bubble).
    public static let bubble: Double = 20
    /// The message box (--radius-box).
    public static let box: Double = 22
    /// A request docked where the message box was (--radius-dock).
    public static let dock: Double = 24
    /// Cards (--radius-card).
    public static let card: Double = 14
    /// Inputs, rows and tiles (--radius-md).
    public static let row: Double = 10
}

/// What a piece of text is, which the app maps to a Dynamic Type style, so the scale is Lantern's and the sizes follow the
/// reader's setting.
public enum TextRole: Sendable, CaseIterable {
    case largeTitle, title, heading, body, reply, callout, footnote, caption, mono
}
