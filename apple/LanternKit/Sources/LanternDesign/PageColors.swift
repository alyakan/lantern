import Foundation

public extension RGBA {
    /// `#rrggbb`, or `#rrggbbaa` when it isn't opaque.
    var hex: String {
        let byte = { (v: Double) in String(format: "%02x", Int((min(max(v, 0), 1) * 255).rounded())) }
        return "#" + byte(r) + byte(g) + byte(b) + (a < 1 ? byte(a) : "")
    }
}

/// The phone's colours as the variables `lantern.css` gives a page on the Mac, so an artifact written for one looks right on the
/// other: `:root{--text:…;--bg:…}`.
public func pageVariables(_ p: Palette, overApp: Bool = false) -> String {
    let dark = p.isDark
    // A page on a sheet in the dark is the sheet's colour, a step up from the ground (the app's Theme.page(overApp:)), and what
    // stands on it another step up.
    let lifted = overApp && dark
    let ground = lifted ? p.surface : p.ground, card = lifted ? p.raised : p.surface
    let series = dark
        ? ["#5aa2ff", "#f0914a", "#5fd08a", "#b48bf0", "#4ccfd0", "#f074b0", "#e3c341"]
        : ["#1d6fd6", "#c4570c", "#1f8a4c", "#8a4fc7", "#0f8a8f", "#c2307a", "#8a7a10"]
    var vars: [(String, String)] = [
        ("--color-scheme", dark ? "dark" : "light"),
        ("--bg", ground.hex),
        ("--pane", ground.hex),
        ("--sidebar", card.hex),
        ("--field", card.hex),
        ("--bg-subtle", card.hex),
        ("--bg-hover", p.raised.hex),
        ("--code-bg", p.codeBackground.hex),
        ("--line", p.line.hex),
        ("--line-strong", p.lineStrong.hex),
        ("--text", p.ink.hex),
        ("--text-2", p.ink2.hex),
        ("--muted", p.muted.hex),
        ("--faint", p.faint.hex),
        ("--accent", p.accent.hex),
        ("--accent-text", p.onAccent.hex),
        ("--accent-ink", p.accentInk.hex),
        ("--add", p.add.hex),
        ("--del", p.del.hex),
        ("--attn", p.attn.hex),
        ("--ui", "-apple-system, system-ui, sans-serif"),
        ("--mono", "Menlo, ui-monospace, monospace"),
        ("--radius", "6px"),
        ("--radius-md", "10px"),
    ]
    for (i, c) in series.enumerated() { vars.append(("--series-\(i + 1)", c)) }
    return ":root{" + vars.map { "\($0.0):\($0.1)" }.joined(separator: ";") + "}"
}

/// The colours of an artifact's page on a sheet, light and dark in one: the web view takes those of the appearance it is drawn
/// in, so a page written to a file once changes with the phone. `dark`: the dark picked in Settings.
public func sheetPageVariables(dark: Palette = .dark) -> String {
    pageVariables(.light, overApp: true) + "@media (prefers-color-scheme:dark){" + pageVariables(dark, overApp: true) + "}"
}
