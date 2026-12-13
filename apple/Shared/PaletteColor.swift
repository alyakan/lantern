import LanternDesign
import SwiftUI

extension Color {
    /// A Saffron & Ink token as a SwiftUI colour (sRGB, as styles.css writes them). Shared, so the widget's card draws in it too.
    init(_ rgba: RGBA) {
        self.init(.sRGB, red: rgba.r, green: rgba.g, blue: rgba.b, opacity: rgba.a)
    }
}
