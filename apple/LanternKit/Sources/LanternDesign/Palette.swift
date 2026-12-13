/// A colour as four channels from 0 to 1, so the tokens are plain values the package can test without SwiftUI.
public struct RGBA: Sendable, Hashable {
    public var r: Double
    public var g: Double
    public var b: Double
    public var a: Double

    public init(r: Double, g: Double, b: Double, a: Double = 1) {
        self.r = r
        self.g = g
        self.b = b
        self.a = a
    }

    /// `#rrggbb` or `#rrggbbaa`, as the Mac's styles.css writes them.
    public init(hex: String) {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        let value = UInt64(digits, radix: 16) ?? 0
        let channel = { (shift: UInt64) in Double((value >> shift) & 0xff) / 255.0 }
        if digits.count == 8 {
            self.init(r: channel(24), g: channel(16), b: channel(8), a: channel(0))
        } else {
            self.init(r: channel(16), g: channel(8), b: channel(0))
        }
    }
}

/// Saffron & Ink: the design system the Mac and the phone share (src/styles.css). Colour means one thing each: saffron is
/// yours (what you act on, what waits for you), cyan is Claude working, green is done, coral is critical only, violet a
/// heads-up in words. Everything else is ink and greys.
public struct Palette: Sendable, Hashable {
    /// The ground: pages and the chat (--bg).
    public var ground: RGBA
    /// A step off the ground: fields, the message box, cards (--field).
    public var surface: RGBA
    /// The raised step: your message bubble, chips (--bg-user).
    public var raised: RGBA
    public var line: RGBA
    public var lineStrong: RGBA
    /// Ink (--text).
    public var ink: RGBA
    /// Secondary text (--text-2).
    public var ink2: RGBA
    /// Icons, rings and small secondary text (--muted).
    public var muted: RGBA
    public var faint: RGBA
    /// Saffron: the primary button's fill and what you picked (--accent).
    public var accent: RGBA
    /// A lit choice's fill (--accent-soft).
    public var accentSoft: RGBA
    /// Text on saffron (--accent-text).
    public var onAccent: RGBA
    /// Saffron as text, rings and outlines, where saffron itself is too light to read (--accent-ink).
    public var accentInk: RGBA
    /// Waiting for you: rings and dots (--attn).
    public var attn: RGBA
    /// Cyan, only while Claude works (--working).
    public var working: RGBA
    /// Green: a chat that finished while you were away (--unread).
    public var done: RGBA
    /// Violet: a heads-up, never a button (--notice).
    public var notice: RGBA
    public var add: RGBA
    /// Coral: critical only (--del).
    public var del: RGBA
    /// A fenced code block (--code-bg).
    public var codeBackground: RGBA

    public static let light = Palette(
        ground: RGBA(hex: "#ffffff"),
        surface: RGBA(hex: "#f7f6f2"),
        raised: RGBA(hex: "#efede7"),
        line: RGBA(hex: "#e3e0d8"),
        lineStrong: RGBA(hex: "#d2cec4"),
        ink: RGBA(hex: "#1a1712"),
        ink2: RGBA(hex: "#3f3b34"),
        muted: RGBA(hex: "#5e5a52"),
        faint: RGBA(hex: "#8c877d"),
        accent: RGBA(hex: "#f2b705"),
        accentSoft: RGBA(hex: "#fff4cc"),
        onAccent: RGBA(hex: "#1a1712"),
        accentInk: RGBA(hex: "#6b4e00"),
        attn: RGBA(hex: "#b38600"),
        working: RGBA(hex: "#0b6e8f"),
        done: RGBA(hex: "#17703a"),
        notice: RGBA(hex: "#5b3fa8"),
        add: RGBA(hex: "#17703a"),
        del: RGBA(hex: "#b83a1f"),
        codeBackground: RGBA(hex: "#efede7")
    )

    public static let dark = Palette(
        ground: RGBA(hex: "#000000"),
        surface: RGBA(hex: "#1c1c1e"),
        raised: RGBA(hex: "#2c2c2e"),
        line: RGBA(hex: "#38383a"),
        lineStrong: RGBA(hex: "#48484a"),
        ink: RGBA(hex: "#ffffff"),
        ink2: RGBA(hex: "#c7c7cc"),
        muted: RGBA(hex: "#9a9aa1"),
        faint: RGBA(hex: "#6e6e73"),
        accent: RGBA(hex: "#f2b705"),
        accentSoft: RGBA(hex: "#3a2e05"),
        onAccent: RGBA(hex: "#1a1712"),
        accentInk: RGBA(hex: "#f2b705"),
        attn: RGBA(hex: "#f2b705"),
        working: RGBA(hex: "#5ad8ff"),
        done: RGBA(hex: "#30d158"),
        notice: RGBA(hex: "#c4a6ff"),
        add: RGBA(hex: "#30d158"),
        del: RGBA(hex: "#ff6a4d"),
        codeBackground: RGBA(hex: "#0f0f11")
    )
}
