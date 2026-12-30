import SwiftUI
import Testing
import LanternDesign
@testable import Lantern

@Suite("Theme")
struct ThemeTests {
    @Test func themeFollowsTheScheme() {
        #expect(Theme.for(.dark).palette == Palette.dark)
        #expect(Theme.for(.light).palette == Palette.light)
        // The dark picked in Settings changes the dark, never the light.
        #expect(Theme.for(.dark, dark: .deep).palette == Palette.deep)
        #expect(Theme.for(.light, dark: .deep).palette == Palette.light)
    }

    @Test func colorFromRGBA() {
        let resolved = Color(RGBA(hex: "#f2b705")).resolve(in: EnvironmentValues())
        #expect(abs(Double(resolved.red) - 0xf2 / 255.0) < 0.002)
        #expect(abs(Double(resolved.green) - 0xb7 / 255.0) < 0.002)
        #expect(abs(Double(resolved.blue) - 0x05 / 255.0) < 0.002)
    }
}
