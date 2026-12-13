import LanternDesign
import LanternView
import SwiftUI

extension Color {
    /// A "#rrggbb" or "#rrggbbaa" the Mac sent (a project's colour), as SwiftUI draws it.
    init(hex: String) {
        self.init(RGBA(hex: hex))
    }
}

extension Theme {
    /// The quiet tint a project with no colour of its own gets, in this theme's greys (what `projectTint` reads the page from).
    var plainTint: Tint {
        palette == .dark ? Tint(bg: "#2c2c2e", fg: "#9a9aa1") : Tint(bg: "#efede7", fg: "#5e5a52")
    }

    /// A project's colour as a fill behind its letter and the colour of the letter, readable on this theme's page.
    func tint(_ projectColor: String?) -> (bg: Color, fg: Color) {
        let t = projectTint(projectColor, plain: plainTint)
        return (Color(hex: t.bg), Color(hex: t.fg))
    }
}
