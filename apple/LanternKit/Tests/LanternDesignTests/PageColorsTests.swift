import LanternDesign
import Testing

@Suite struct PageColorsTests {
    @Test func aColourWritesItselfAsHex() {
        #expect(RGBA(hex: "#f2b705").hex == "#f2b705")
        #expect(RGBA(hex: "#1a171214").hex == "#1a171214")
    }

    @Test func aPageGetsThePhonesColoursUnderTheMacsNames() {
        let light = pageVariables(.light)
        let dark = pageVariables(.dark)
        for name in ["--text", "--bg", "--pane", "--line", "--muted", "--accent", "--add", "--del", "--series-1", "--series-7", "--mono"] {
            #expect(light.contains("\(name):"))
        }
        #expect(light.contains("--color-scheme:light"))
        #expect(dark.contains("--color-scheme:dark"))
        #expect(dark.contains("--text:\(Palette.dark.ink.hex)"))
        #expect(light.hasPrefix(":root{"))
        #expect(light != dark)
    }
}
