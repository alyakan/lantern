import Foundation
import Testing
@testable import LanternDesign

@Suite("Saffron & Ink")
struct PaletteTests {
    @Test func lightMatchesTheMac() {
        let p = Palette.light
        #expect(p.ground == RGBA(hex: "#ffffff"))
        #expect(p.surface == RGBA(hex: "#f7f6f2"))
        #expect(p.raised == RGBA(hex: "#efede7"))
        #expect(p.ink == RGBA(hex: "#1a1712"))
        #expect(p.accent == RGBA(hex: "#f2b705"))
        #expect(p.accentInk == RGBA(hex: "#6b4e00"))
        #expect(p.attn == RGBA(hex: "#b38600"))
        #expect(p.working == RGBA(hex: "#0b6e8f"))
        #expect(p.done == RGBA(hex: "#17703a"))
        #expect(p.del == RGBA(hex: "#b83a1f"))
    }

    @Test func darkMatchesTheMac() {
        let p = Palette.dark
        #expect(p.ground == RGBA(hex: "#1c1c1e"))
        #expect(p.surface == RGBA(hex: "#262628"))
        #expect(p.raised == RGBA(hex: "#323234"))
        #expect(p.line == RGBA(hex: "#3c3c3f"))
        #expect(p.lineStrong == RGBA(hex: "#515154"))
        #expect(p.track == RGBA(hex: "#444447"))
        #expect(p.ink == RGBA(hex: "#e8e6e1"))
        #expect(p.ink2 == RGBA(hex: "#c1bfba"))
        #expect(p.muted == RGBA(hex: "#a4a29d"))
        #expect(p.faint == RGBA(hex: "#83817c"))
        #expect(p.codeBackground == RGBA(hex: "#121214"))
        #expect(p.accent == RGBA(hex: "#f2b705"))
        #expect(p.working == RGBA(hex: "#5ad8ff"))
        #expect(p.done == RGBA(hex: "#30d158"))
        #expect(p.del == RGBA(hex: "#ff6a4d"))
    }

    @Test func deepInkMatchesTheMac() {
        let p = Palette.deep
        #expect(p.ground == RGBA(hex: "#0f1115"))
        #expect(p.surface == RGBA(hex: "#1e222a"))
        #expect(p.raised == RGBA(hex: "#2a2f38"))
        #expect(p.line == RGBA(hex: "#31363f"))
        #expect(p.lineStrong == RGBA(hex: "#464c57"))
        #expect(p.track == RGBA(hex: "#383e48"))
        #expect(p.ink == RGBA(hex: "#e3e5ea"))
        #expect(p.ink2 == RGBA(hex: "#bbbfc8"))
        #expect(p.muted == RGBA(hex: "#989ca5"))
        #expect(p.faint == RGBA(hex: "#757a84"))
        #expect(p.codeBackground == RGBA(hex: "#171b21"))
    }

    /// Deep ink is Dark with other neutrals: with those put back, the two are the same.
    @Test func deepInkChangesOnlyTheNeutrals() {
        var p = Palette.deep
        let d = Palette.dark
        for role in [\Palette.ground, \.surface, \.raised, \.line, \.lineStrong, \.track, \.ink, \.ink2, \.muted, \.faint, \.codeBackground] {
            #expect(p[keyPath: role] != d[keyPath: role])
            p[keyPath: role] = d[keyPath: role]
        }
        #expect(p == d)
    }

    /// Words read at 4.5:1 or more on every surface, and never in pure white on pure black, which glares.
    @Test(arguments: DarkShade.allCases)
    func eachDarkReadsWithoutGlare(_ shade: DarkShade) {
        let p = shade.palette
        #expect(p.isDark)
        for surface in [p.ground, p.surface, p.raised, p.codeBackground] {
            #expect(surface != RGBA(hex: "#000000"))
            for words in [p.ink, p.ink2, p.muted] {
                #expect(words != RGBA(hex: "#ffffff"))
                #expect(contrast(words, surface) >= 4.5)
            }
        }
        #expect(contrast(p.ink, p.ground) < 16)
    }

    private func contrast(_ a: RGBA, _ b: RGBA) -> Double {
        let light = { (c: RGBA) in
            let l = [c.r, c.g, c.b].map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] + 0.05
        }
        return max(light(a), light(b)) / min(light(a), light(b))
    }

    @Test func hexParses() {
        let c = RGBA(hex: "#1a171214")
        #expect(c.r == 0x1a / 255.0)
        #expect(c.g == 0x17 / 255.0)
        #expect(c.b == 0x12 / 255.0)
        #expect(c.a == 0x14 / 255.0)
        #expect(RGBA(hex: "#ffffff").a == 1)
    }

    @Test(arguments: [Palette.light, Palette.dark, Palette.deep])
    func saffronIsOnlyForAction(_ p: Palette) {
        #expect(p.accent != p.working)
        #expect(p.accent != p.done)
        #expect(p.accent != p.notice)
    }

    @Test func radiiAreTheMacs() {
        #expect(Radius.bubble == 20)
        #expect(Radius.box == 22)
        #expect(Radius.dock == 24)
        #expect(Radius.card == 14)
        #expect(Radius.row == 10)
    }
}
