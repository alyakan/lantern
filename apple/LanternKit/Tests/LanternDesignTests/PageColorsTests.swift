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

    @Test func aDiagramIsColouredFromThePalette() {
        for palette in [Palette.light, .dark] {
            let vars = mermaidThemeVariables(palette)
            #expect(vars["background"] == palette.codeBackground.hex)
            #expect(vars["primaryTextColor"] == palette.ink.hex)
            #expect(vars["lineColor"] == palette.ink2.hex)
            #expect(vars["noteBorderColor"] == palette.accent.hex)
            // Every colour is a hex mermaid can read (its base theme works out shades from them).
            for (key, value) in vars where key != "fontSize" {
                #expect(value.hasPrefix("#") && [7, 9].contains(value.count), "\(key): \(value)")
            }
        }
        // A node stands off the card: white on the light card, iOS's raised grey on the dark one.
        #expect(mermaidThemeVariables(.light)["primaryColor"] == Palette.light.ground.hex)
        #expect(mermaidThemeVariables(.dark)["primaryColor"] == Palette.dark.raised.hex)
    }
}
