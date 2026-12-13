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
        #expect(p.ground == RGBA(hex: "#000000"))
        #expect(p.surface == RGBA(hex: "#1c1c1e"))
        #expect(p.raised == RGBA(hex: "#2c2c2e"))
        #expect(p.ink == RGBA(hex: "#ffffff"))
        #expect(p.muted == RGBA(hex: "#9a9aa1"))
        #expect(p.accent == RGBA(hex: "#f2b705"))
        #expect(p.working == RGBA(hex: "#5ad8ff"))
        #expect(p.done == RGBA(hex: "#30d158"))
        #expect(p.del == RGBA(hex: "#ff6a4d"))
    }

    @Test func hexParses() {
        let c = RGBA(hex: "#1a171214")
        #expect(c.r == 0x1a / 255.0)
        #expect(c.g == 0x17 / 255.0)
        #expect(c.b == 0x12 / 255.0)
        #expect(c.a == 0x14 / 255.0)
        #expect(RGBA(hex: "#ffffff").a == 1)
    }

    @Test(arguments: [Palette.light, Palette.dark])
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
