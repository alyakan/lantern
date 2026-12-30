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

    /// A sheet in the dark is a step up from the ground, and its page is that colour too, so the two read as one surface. Light
    /// and dark come in one, the dark for a web view drawn in the dark, so a page's file is written once.
    @Test func aSheetsPageHasTheSheetsGroundInBothAppearances() {
        let both = sheetPageVariables().components(separatedBy: "@media (prefers-color-scheme:dark){")
        #expect(both.count == 2)
        #expect(both.last?.hasSuffix("}}") == true)
        let light = both.first ?? "", dark = both.last ?? ""
        for name in ["--bg", "--pane"] {
            #expect(light.contains("\(name):\(Palette.light.ground.hex);"))
            #expect(dark.contains("\(name):\(Palette.dark.surface.hex);"))
        }
        // What stands on the page stands another step up.
        for name in ["--sidebar", "--field", "--bg-subtle"] {
            #expect(light.contains("\(name):\(Palette.light.surface.hex);"))
            #expect(dark.contains("\(name):\(Palette.dark.raised.hex);"))
        }
        #expect(dark.contains("--color-scheme:dark;"))
        // The dark picked in Settings.
        #expect(sheetPageVariables(dark: .deep).contains("--bg:\(Palette.deep.surface.hex);"))
        #expect(pageVariables(.deep).contains("--color-scheme:dark"))
        // A page that is not on a sheet (a card's picture) is as it was.
        #expect(pageVariables(.dark).contains("--pane:\(Palette.dark.ground.hex);"))
    }

    @Test func aDiagramIsColouredFromThePalette() {
        for palette in [Palette.light, .dark, .deep] {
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
